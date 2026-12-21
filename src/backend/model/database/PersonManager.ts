import {SQLConnection} from './SQLConnection';
import {PersonEntry} from './enitites/person/PersonEntry';
import {SQL_COLLATE} from './enitites/EntityUtils';
import {PersonJunctionTable} from './enitites/person/PersonJunctionTable';
import {ProjectedPersonCacheEntity} from './enitites/person/ProjectedPersonCacheEntity';
import {SessionContext} from '../SessionContext';
import {ProjectionAwareManager} from './ProjectionAwareManager';
import {Utils} from '../../../common/Utils';
import {FaceRegion} from '../../../common/entities/PhotoDTO';
import {MediaDTOUtils} from '../../../common/entities/MediaDTO';
import {MediaEntity} from './enitites/MediaEntity';
import {Config} from '../../../common/config/private/Config';
import {ProjectPath} from '../../ProjectPath';
import {Logger} from '../../Logger';
import {promises as fsp} from 'node:fs';
import * as path from 'node:path';

const LOG_TAG = '[PersonManager]';

/**
 * A face of the person that can be the portrait (see PersonManager.pickSample)
 */
export interface SampleCandidate {
  id: number;
  rating: number | null;
  date: number;
  faces: string | FaceRegion[] | null;
  width?: number;
  height?: number;
  path?: string; // relative to the media folder
}

/**
 * A person on a media, see PersonJunctionTable
 */
export interface MediaFace {
  name: string;
  mediaId: number;
  hasThumbnail: boolean;
}

export class PersonManager extends ProjectionAwareManager<PersonEntry> {

  /**
   * The faces of a media, as saveFaces() needs them
   */
  public static toMediaFaces(media: MediaEntity, faces: FaceRegion[] | null | undefined): MediaFace[] {
    const isPhoto = MediaDTOUtils.isPhoto(media);
    return (faces ?? []).map(f => ({name: f.name, mediaId: media.id, hasThumbnail: isPhoto && !!f.box}));
  }

  async setFavourite(name: string, isFavourite: boolean): Promise<void> {
    const connection = await SQLConnection.getConnection();
    const repository = connection.getRepository(PersonEntry);
    const person = await repository
      .createQueryBuilder('person')
      .limit(1)
      .where('person.name LIKE :name COLLATE ' + SQL_COLLATE, {name})
      .getOne();

    if (!person) {
      throw new Error('Person not found: ' + name);
    }
    person.isFavourite = isFavourite;
    await repository.save(person);

    // reset memory cache after person update. DB cache entry did not change, no need to reset that
    this.resetMemoryCache();

    return;
  }

  /**
   * Used for statistic
   */
  public async countFaces(): Promise<number> {
    const connection = await SQLConnection.getConnection();
    return await connection
      .getRepository(PersonJunctionTable)
      .createQueryBuilder('personJunction')
      .getCount();
  }

  public async get(session: SessionContext, name: string): Promise<PersonEntry | undefined> {
    const persons = await this.getAll(session);
    return persons.find((p): boolean => p.name === name);
  }

  public async saveAll(
    persons: MediaFace[]
  ): Promise<void> {
    const toSave: MediaFace[] = [];
    const connection = await SQLConnection.getConnection();
    const personRepository = connection.getRepository(PersonEntry);
    const personJunction = connection.getRepository(PersonJunctionTable);

    const savedPersons = await personRepository.find();
    // filter already existing persons
    for (const personToSave of persons) {
      const person = savedPersons.find(
        (p): boolean => p.name === personToSave.name
      );
      if (!person) {
        toSave.push(personToSave);
      }
    }

    if (toSave.length > 0) {
      for (let i = 0; i < toSave.length / 200; i++) {
        const saving = toSave.slice(i * 200, (i + 1) * 200);
        // saving person
        const inserted = await personRepository.insert(
          saving.map((p) => ({name: p.name}))
        );
        // saving junction table
        const junctionTable = inserted.identifiers.map((idObj, j) => ({
          person: idObj, media: {id: saving[j].mediaId}, hasThumbnail: saving[j].hasThumbnail
        }));
        await personJunction.insert(junctionTable);
      }
    }
  }

  /**
   * Makes the faces (person - media connections) of some media match the given faces (one per face region):
   * adds the missing persons and connections and removes the connections that are gone.
   * @param scope the media whose faces are given: every media of a directory (indexing) or the listed ones
   */
  public async saveFaces(scope: { directoryId: number } | { mediaIds: number[] },
                         faces: MediaFace[]): Promise<void> {
    const connection = await SQLConnection.getConnection();
    const personJunctionTable = connection.getRepository(PersonJunctionTable);

    // one entry per person; saveAll also connects a new person to the media of this entry
    await this.saveAll([...new Map(faces.map((f) => [f.name, f])).values()]);
    // get saved persons without triggering denormalized data update (i.e.: do not use PersonManager.get).
    const savedPersons = await connection.getRepository(PersonEntry).find();

    const indexedQuery = () => personJunctionTable
      .createQueryBuilder('face')
      .leftJoin('face.media', 'media')
      .addSelect('media.id')
      .leftJoinAndSelect('face.person', 'person');
    const indexedFaces: PersonJunctionTable[] = [];
    if ('directoryId' in scope) {
      indexedFaces.push(...await indexedQuery().where('media.directory = :directory', {directory: scope.directoryId}).getMany());
    } else {
      for (const ids of Utils.chunkArrays(scope.mediaIds, 500)) {
        indexedFaces.push(...await indexedQuery().where('media.id IN (:...ids)', {ids}).getMany());
      }
    }

    const faceToInsert: { person: { id: number }, media: { id: number }, hasThumbnail: boolean }[] = [];
    for (const face of faces) {
      // was the Person - media connection already indexed (one that got or lost its region is replaced)
      const i = indexedFaces.findIndex((f) => f.person.name === face.name && f.media.id === face.mediaId &&
        f.hasThumbnail === face.hasThumbnail);
      if (i !== -1) {
        indexedFaces.splice(i, 1);
        continue;
      }
      // saveAll() above saved every person
      faceToInsert.push({
        person: savedPersons.find((p) => p.name === face.name)!, media: {id: face.mediaId}, hasThumbnail: face.hasThumbnail
      });
    }
    for (const chunk of Utils.chunkArrays(faceToInsert, 100)) {
      await personJunctionTable.insert(chunk);
    }
    await personJunctionTable.remove(indexedFaces, {
      chunk: Math.max(Math.ceil(indexedFaces.length / 500), 1),
    });
  }

  /**
   * Invalidates every person, also on the change of a single directory:
   * the faces are already removed from the DB by then, so the persons who lost their last face there can't be found.
   */
  protected async invalidateDBCache(): Promise<void> {
    const connection = await SQLConnection.getConnection();
    await connection.getRepository(ProjectedPersonCacheEntity)
      .createQueryBuilder()
      .update()
      .set({valid: false})
      .execute();
  }

  protected async loadEntities(session: SessionContext): Promise<PersonEntry[]> {
    await this.updateCacheForAll(session);
    const connection = await SQLConnection.getConnection();
    const personRepository = connection.getRepository(PersonEntry);
    return await personRepository
      .createQueryBuilder('person')
      .leftJoin('person.cache', 'cache', 'cache.projectionKey = :pk', {pk: session.user.projectionKey})
      .leftJoin('cache.sampleRegion', 'sampleRegion')
      .leftJoin('sampleRegion.media', 'media')
      .leftJoin('media.directory', 'directory')
      .select([
        'person.id',
        'person.name',
        'person.isFavourite',
        'cache.count',
        'sampleRegion',
        'media',
        'directory.path',
        'directory.name'
      ])
      .where('cache.valid = 1 AND cache.count > 0')
      .getMany();
  }

  private static readonly CLOSE_UP_RATIO = 0.35;
  private static readonly MIN_FACE_SIDE = 200;
  private static readonly NEIGHBOUR_SHARE = 0.3;
  public static readonly SAMPLES_FILE = 'person-samples.json';

  /**
   * Picks the face shown as the person's portrait. A path listed for the
   * person in <dbFolder>/person-samples.json wins (written by an external
   * face analysis, see README). Otherwise: best rated, then a usable face
   * (whole face with its margin inside the photo, at most a sliver of another
   * face in the crop, not a close-up, at least 200 px), then the largest face,
   * then the newest.
   */
  public static pickSample(candidates: SampleCandidate[], personName: string, preferredPath?: string): number | null {
    const margin = Config.Media.Photo.personFaceMargin / 2;
    let best: { id: number, key: number[] } | null = null;
    for (const c of candidates) {
      let faces: FaceRegion[] = [];
      try {
        faces = (typeof c.faces === 'string' ? JSON.parse(c.faces) as FaceRegion[] : c.faces) || [];
      } catch {
        // unreadable faces: area 0
      }
      const face = faces.find(f => f.name === personName);
      const box = face?.box;
      const area = box ? box.width * box.height : 0;
      let framed = false;
      let alone = false;
      let closeUp = true;
      if (box && c.width && c.height) {
        const cut = {
          left: box.left - box.width * margin,
          top: box.top - box.height * margin,
          right: box.left + box.width * (1 + margin),
          bottom: box.top + box.height * (1 + margin),
        };
        framed = cut.left >= 0 && cut.top >= 0 && cut.right <= c.width && cut.bottom <= c.height;
        // a sliver of a neighbour's face in the crop is fine
        alone = !faces.some(f => {
          if (f === face || !f.box) {
            return false;
          }
          const w = Math.min(cut.right, f.box.left + f.box.width) - Math.max(cut.left, f.box.left);
          const h = Math.min(cut.bottom, f.box.top + f.box.height) - Math.max(cut.top, f.box.top);
          return w > 0 && h > 0 && w * h > PersonManager.NEIGHBOUR_SHARE * f.box.width * f.box.height;
        });
        closeUp = Math.max(box.width / c.width, box.height / c.height) > PersonManager.CLOSE_UP_RATIO;
      }
      const usable = framed && alone && !closeUp && area >= PersonManager.MIN_FACE_SIDE * PersonManager.MIN_FACE_SIDE;
      const preferred = !!preferredPath && !!box && c.path === preferredPath;
      const key = [+preferred, c.rating || 0, +usable, +(framed && alone), +framed, area, Number(c.date) || 0];
      if (!best || PersonManager.compareKeys(key, best.key) > 0) {
        best = {id: c.id, key};
      }
    }
    return best ? best.id : null;
  }

  private static compareKeys(a: number[], b: number[]): number {
    for (let i = 0; i < a.length; ++i) {
      if (a[i] !== b[i]) {
        return a[i] - b[i];
      }
    }
    return 0;
  }

  /**
   * Optional {"person name": "dir/sub/photo.jpg"} in the database folder,
   * paths relative to the media folder.
   */
  private static async loadPreferredSamples(): Promise<Record<string, string>> {
    try {
      return JSON.parse(await fsp.readFile(path.join(ProjectPath.DBFolder, PersonManager.SAMPLES_FILE), 'utf8')) as Record<string, string> || {};
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        Logger.warn(LOG_TAG, 'Ignoring ' + PersonManager.SAMPLES_FILE + ': ' + (e as Error).message);
      }
      return {};
    }
  }

  /**
   * The portraits of a batch of persons (see pickSample): one query per
   * person, so only the faces of one person are in memory at a time.
   */
  private static async pickSamples(session: SessionContext, personIds: number[]): Promise<Record<number, number>> {
    const connection = await SQLConnection.getConnection();
    const preferred = await PersonManager.loadPreferredSamples();
    const persons = await connection.getRepository(PersonEntry).createQueryBuilder('person')
      .select(['person.id', 'person.name']).where('person.id IN (:...personIds)', {personIds}).getMany();
    const samples: Record<number, number> = {};
    for (const person of persons) {
      const qb = connection
        .getRepository(PersonJunctionTable)
        .createQueryBuilder('pjt')
        .innerJoin('pjt.media', 'media')
        .leftJoin('media.directory', 'directory')
        .where('pjt.person = :personId', {personId: person.id})
        .andWhere('pjt.hasThumbnail = :hasThumbnail', {hasThumbnail: true});
      if (session.projectionQuery) {
        qb.andWhere(session.projectionQuery);
      }
      const rows = await qb
        .select('pjt.id', 'id')
        .addSelect('media.metadata.rating', 'rating')
        .addSelect('media.metadata.creationDate', 'date')
        .addSelect('media.metadata.faces', 'faces')
        .addSelect('media.metadata.size.width', 'width')
        .addSelect('media.metadata.size.height', 'height')
        .addSelect('directory.path', 'dirPath')
        .addSelect('directory.name', 'dirName')
        .addSelect('media.name', 'name')
        .getRawMany<{
          id: string, rating: number | null, date: number, faces: string | null, width: number,
          height: number, dirPath: string, dirName: string, name: string
        }>();
      const best = PersonManager.pickSample(rows.map(r => ({
        id: parseInt(r.id, 10), rating: r.rating, date: r.date, faces: r.faces, width: r.width, height: r.height,
        path: path.posix.join(r.dirPath || '', r.dirName || '', r.name)
      })), person.name, preferred[person.name]);
      if (best !== null) {
        samples[person.id] = best;
      }
    }
    return samples;
  }

  private async updateCacheForAll(session: SessionContext): Promise<void> {
    const connection = await SQLConnection.getConnection();
    const projectionKey = session.user.projectionKey;

    // Get all persons that need cache updates (either missing or invalid)
    const personsNeedingUpdate = await connection
      .getRepository(PersonEntry)
      .createQueryBuilder('person')
      .leftJoin('person.cache', 'cache', 'cache.projectionKey = :projectionKey', {projectionKey})
      .where('cache.id IS NULL OR cache.valid = false')
      .select(['person.id'])
      .getMany();

    if (personsNeedingUpdate.length === 0) {
      return;
    }

    // Process persons in batches to avoid memory issues
    const batchSize = 200;
    for (let i = 0; i < personsNeedingUpdate.length; i += batchSize) {
      const batch = personsNeedingUpdate.slice(i, i + batchSize);
      const personIds = batch.map(p => p.id);

      // The visible faces of the persons in the batch, numbered per person from the best rated, newest photo.
      // Those without a thumbnail (on a video or without a region) come last: they count, but can't be the sample.
      const facesQb = connection
        .getRepository(PersonJunctionTable)
        .createQueryBuilder('pjt')
        .innerJoin('pjt.media', 'media')
        .where('pjt.person IN (:...personIds)', {personIds});

      // Apply projection query if it exists
      if (session.projectionQuery) {
        if (session.hasDirectoryProjection) {
          facesQb.leftJoin('media.directory', 'directory');
        }
        facesQb.andWhere(session.projectionQuery);
      }
      facesQb.select('pjt.id', 'faceId')
        .addSelect('pjt.person', 'personId')
        .addSelect('pjt.hasThumbnail', 'hasThumbnail')
        .addSelect('COUNT(*) OVER (PARTITION BY pjt.person)', 'faceCount')
        .addSelect('ROW_NUMBER() OVER (PARTITION BY pjt.person ' +
          'ORDER BY pjt.hasThumbnail DESC, media.metadata.rating DESC, media.metadata.creationDate DESC, pjt.id)', 'faceRank');

      // Count and sample face (the first one) of every person in one query
      const rows = await connection.createQueryBuilder()
        .select(['faces.faceId AS faceId', 'faces.personId AS personId', 'faces.faceCount AS faceCount', 'faces.hasThumbnail AS hasThumbnail'])
        .from('(' + facesQb.getQuery() + ')', 'faces')
        .where('faces.faceRank = 1')
        .setParameters(facesQb.getParameters())
        .getRawMany<{ faceId: string, personId: string, faceCount: string, hasThumbnail: number }>();

      const counts: Record<number, number> = {};
      const topSamples: Record<number, number> = {};
      for (const r of rows) {
        const personId = parseInt(r.personId, 10);
        counts[personId] = parseInt(r.faceCount, 10);
      }
      // Fork: the portrait follows pickSample (largest usable face, person-samples.json), not only rating and date
      Object.assign(topSamples, await PersonManager.pickSamples(session, personIds));

      // Batch upsert cache entries to minimize DB transactions
      const cacheRepo = connection.getRepository(ProjectedPersonCacheEntity);
      const cacheEntriesToSave: ProjectedPersonCacheEntity[] = [];

      // Get existing cache entries for this batch
      const existingEntries = await cacheRepo
        .createQueryBuilder('cache')
        .leftJoinAndSelect('cache.person', 'person')
        .where('cache.projectionKey = :projectionKey', {projectionKey})
        .andWhere('cache.person IN (:...personIds)', {personIds})
        .getMany();

      const existingByPersonId = existingEntries.reduce((acc, entry) => {
        acc[entry.person.id] = entry;
        return acc;
      }, {} as Record<number, ProjectedPersonCacheEntity>);

      for (const person of batch) {
        const count = counts[person.id] || 0;
        const sampleRegionId = topSamples[person.id] || null;

        let cacheEntry = existingByPersonId[person.id];
        if (cacheEntry) {
          // Update existing entry
          cacheEntry.count = count;
          cacheEntry.sampleRegion = sampleRegionId ? {id: sampleRegionId} as PersonJunctionTable : null;
          cacheEntry.valid = true;
        } else {
          // Create new entry
          cacheEntry = new ProjectedPersonCacheEntity();
          cacheEntry.projectionKey = projectionKey;
          cacheEntry.person = {id: person.id} as PersonEntry;
          cacheEntry.count = count;
          cacheEntry.sampleRegion = sampleRegionId ? {id: sampleRegionId} as PersonJunctionTable : null;
          cacheEntry.valid = true;
        }

        cacheEntriesToSave.push(cacheEntry);
      }

      // Batch save all cache entries for this batch
      if (cacheEntriesToSave.length > 0) {
        await cacheRepo.save(cacheEntriesToSave);
      }
    }
  }

}
