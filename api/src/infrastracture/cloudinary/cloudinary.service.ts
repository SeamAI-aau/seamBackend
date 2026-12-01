import { Injectable } from '@nestjs/common';
import { createReadStream } from 'fs';
import { get as httpsGet } from 'https';
import type { IncomingMessage } from 'http';
import { v2 as cloudinary } from 'cloudinary';
import type { UploadApiResponse, UploadApiOptions } from 'cloudinary';
import { ConfigService } from '@nestjs/config';
import { Logger } from 'nestjs-pino';

import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { CloudinaryUploadResult } from './types/cloudinary.types';
import type { MeetingAudioUploadOptions } from './types/cloudinary.types';
import {
  CLOUDINARY_MEETING_AUDIO_FOLDER,
  CLOUDINARY_VOICE_SAMPLE_FOLDER,
  CLOUDINARY_AVATAR_FOLDER,
  CLOUDINARY_AUDIO_RESOURCE_TYPE,
} from './constants/cloudinary.constants';

const VOICE_SAMPLE_STREAM_TIMEOUT_MS = 15_000;
const VOICE_SAMPLE_MAX_REDIRECTS = 3;

@Injectable()
export class CloudinaryService {
  constructor(private readonly config: ConfigService, private readonly logger: Logger) {
    cloudinary.config({
      cloud_name: this.config.get<string>('CLOUDINARY_CLOUD_NAME'),
      api_key: this.config.get<string>('CLOUDINARY_API_KEY'),
      api_secret: this.config.get<string>('CLOUDINARY_API_SECRET'),
    });
  }

  /**
   * Upload meeting audio to Cloudinary. Returns a stable URL and public ID.
   * Use the URL for playback and publicId for future deletion if needed.
   */
  async uploadMeetingAudio(
    file: Express.Multer.File,
    options: MeetingAudioUploadOptions = {},
  ): Promise<CloudinaryUploadResult> {
    const folder = this.buildMeetingAudioFolder(options.folderPrefix);
    const result = await this.uploadStream(file, {
      resource_type: CLOUDINARY_AUDIO_RESOURCE_TYPE,
      folder,
    }, 'audio');
    return this.toUploadResult(result);
  }

  /**
   * Upload user voice sample for profile setup (transcription/speaker recognition).
   * Stored under voice-samples/{userId}/.
   */
  async uploadVoiceSample(
    file: Express.Multer.File,
    userId: string,
  ): Promise<CloudinaryUploadResult> {
    const folder = `${CLOUDINARY_VOICE_SAMPLE_FOLDER}/${userId}`;
    const result = await this.uploadStream(file, {
      resource_type: CLOUDINARY_AUDIO_RESOURCE_TYPE,
      folder,
    }, 'voice sample');
    return this.toUploadResult(result);
  }

  /**
   * Upload user profile avatar image. Stored under avatars/{userId}/.
   */
  async uploadAvatar(
    file: Express.Multer.File,
    userId: string,
  ): Promise<CloudinaryUploadResult> {
    const folder = `${CLOUDINARY_AVATAR_FOLDER}/${userId}`;
    const result = await this.uploadStream(file, {
      resource_type: 'image',
      folder,
    }, 'avatar');
    return this.toUploadResult(result);
  }

  /**
   * Get a readable stream for a stored voice sample by its URL.
   * The URL is never exposed to the client; it is only used server-side.
   */
  async getVoiceSampleStream(url: string): Promise<IncomingMessage> {
    const fail = (): AppException =>
      new AppException(
        ErrorCode.CLOUDINARY_UPLOAD_FAILED,
        'Failed to stream voice sample from Cloudinary',
        502,
      );

    const fetchUrl = (target: string, redirectsLeft: number): Promise<IncomingMessage> =>
      new Promise((resolve, reject) => {
        const req = httpsGet(target, (response) => {
          const status = response.statusCode;
          if (status && status >= 300 && status < 400 && response.headers?.location) {
            response.resume();
            if (redirectsLeft <= 0) {
              this.logger.warn({ url, statusCode: status }, 'Voice sample stream: too many redirects');
              reject(fail());
              return;
            }
            let next: string;
            try {
              next = new URL(response.headers.location as string, target).toString();
            } catch {
              reject(fail());
              return;
            }
            if (!next.startsWith('https://')) {
              reject(fail());
              return;
            }
            fetchUrl(next, redirectsLeft - 1).then(resolve, reject);
            return;
          }
          if (!status || status >= 300) {
            this.logger.warn(
              { url, statusCode: status },
              'Cloudinary voice sample stream failed',
            );
            response.resume();
            reject(fail());
            return;
          }

          resolve(response);
        });
        req.setTimeout(VOICE_SAMPLE_STREAM_TIMEOUT_MS, () => {
          this.logger.warn({ url }, 'Cloudinary voice sample stream timed out');
          req.destroy(new Error('Voice sample stream timed out'));
        });
        req.on('error', (error) => {
          this.logger.warn({ url, err: error }, 'Cloudinary voice sample stream error');
          reject(fail());
        });
      });

    return fetchUrl(url, VOICE_SAMPLE_MAX_REDIRECTS);
  }

  /**
   * Delete an asset by public ID. Use for cleanup when a meeting (and its audio) is removed.
   */
  async deleteByPublicId(
    publicId: string,
    resourceType: 'image' | 'video' = CLOUDINARY_AUDIO_RESOURCE_TYPE,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      cloudinary.uploader.destroy(
        publicId,
        { resource_type: resourceType },
        (error) => {
          if (error) {
            this.logger.warn({ publicId, err: error }, 'Cloudinary delete failed');
            reject(
              new AppException(
                ErrorCode.CLOUDINARY_UPLOAD_FAILED,
                'Failed to delete asset from Cloudinary',
                500,
              ),
            );
            return;
          }
          resolve();
        },
      );
    });
  }

  private buildMeetingAudioFolder(prefix?: string): string {
    if (prefix?.trim()) {
      return `${CLOUDINARY_MEETING_AUDIO_FOLDER}/${prefix.trim()}`;
    }
    return CLOUDINARY_MEETING_AUDIO_FOLDER;
  }

  private toUploadResult(result: UploadApiResponse): CloudinaryUploadResult {
    const url = result.secure_url ?? result.url;
    if (!url) {
      throw new AppException(
        ErrorCode.CLOUDINARY_UPLOAD_FAILED,
        'Cloudinary did not return an URL',
        500,
      );
    }
    return {
      url,
      publicId: result.public_id ?? '',
    };
  }

  private uploadStream(
    file: Express.Multer.File,
    options: UploadApiOptions,
    label = 'audio',
  ): Promise<UploadApiResponse> {
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(options, (error, result) => {
        if (error || !result) {
          this.logger.warn({ err: error }, 'Cloudinary upload failed');
          reject(
            new AppException(
              ErrorCode.CLOUDINARY_UPLOAD_FAILED,
              `Failed to upload ${label} to Cloudinary`,
              500,
            ),
          );
          return;
        }
        resolve(result);
      });

      const onStreamError = (error: Error) => {
        uploadStream.destroy();
        this.logger.warn({ err: error }, 'Error streaming file to Cloudinary');
        reject(
          new AppException(
            ErrorCode.CLOUDINARY_UPLOAD_FAILED,
            `Failed to stream ${label} to Cloudinary`,
            500,
          ),
        );
      };

      if (file.buffer) {
        uploadStream.end(file.buffer);
        return;
      }

      if (file.path) {
        const readStream = createReadStream(file.path);
        readStream.on('error', onStreamError);
        readStream.pipe(uploadStream);
        return;
      }

      if (file.stream) {
        file.stream.on('error', onStreamError);
        file.stream.pipe(uploadStream);
        return;
      }

      uploadStream.destroy();
      reject(
        new AppException(
          ErrorCode.CLOUDINARY_UPLOAD_FAILED,
          'No file data available for upload',
          400,
        ),
      );
    });
  }
}
