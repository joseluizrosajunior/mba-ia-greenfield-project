import { DataSource, Repository } from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import { User } from '../../users/entities/user.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { Video } from './video.entity';
import { VideoStatus } from '../video-status.enum';

const ALL_ENTITIES = [User, Channel, Video];

/**
 * Integration — requires PostgreSQL via Docker Compose.
 * Run: docker compose exec nestjs-api npm run test:integration
 */
describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let userRepository: Repository<User>;
  let channelRepository: Repository<Channel>;
  let videoRepository: Repository<Video>;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    userRepository = dataSource.getRepository(User);
    channelRepository = dataSource.getRepository(Channel);
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query('DELETE FROM "videos"');
    await cleanAllTables(dataSource);
  });

  async function createChannel(): Promise<Channel> {
    const user = await userRepository.save(
      userRepository.create({
        email: `video_user_${Date.now()}@example.com`,
        password: 'hashed-password',
      }),
    );
    return channelRepository.save(
      channelRepository.create({
        name: 'test',
        nickname: `test_${Date.now()}`,
        user_id: user.id,
      }),
    );
  }

  it('persists a video linked to a channel with draft status by default', async () => {
    const channel = await createChannel();
    const video = await videoRepository.save(
      videoRepository.create({
        channel_id: channel.id,
        title: 'My video',
        slug: 'Ab3xK9mQ2zR',
        original_filename: 'my-video.mp4',
        mime_type: 'video/mp4',
      }),
    );

    expect(video.id).toBeDefined();
    expect(video.status).toBe(VideoStatus.DRAFT);
    expect(video.channel_id).toBe(channel.id);

    const found = await videoRepository.findOne({
      where: { slug: 'Ab3xK9mQ2zR' },
      relations: ['channel'],
    });
    expect(found?.channel.id).toBe(channel.id);
  });

  it('enforces slug uniqueness', async () => {
    const channel = await createChannel();
    await videoRepository.save(
      videoRepository.create({
        channel_id: channel.id,
        title: 'First',
        slug: 'Ab3xK9mQ2zR',
        original_filename: 'first.mp4',
        mime_type: 'video/mp4',
      }),
    );

    await expect(
      videoRepository.save(
        videoRepository.create({
          channel_id: channel.id,
          title: 'Second',
          slug: 'Ab3xK9mQ2zR',
          original_filename: 'second.mp4',
          mime_type: 'video/mp4',
        }),
      ),
    ).rejects.toThrow();
  });
});
