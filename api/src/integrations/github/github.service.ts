import { Injectable, Inject } from '@nestjs/common';
import axios, { type AxiosResponse } from 'axios';
import { ConfigService } from '@nestjs/config';
import { encrypt, decrypt } from '../../common/utils/encryption.util';
import { signOAuthState, verifyOAuthState } from '../../common/utils/oauth-state.util';
import type { IGithubRepository } from './github.repository';
import { GITHUB_REPOSITORY } from './github.tokens';
import type { GitHubTokenResponse, GitHubUser } from './types/github-api.types';
import type { GitHubAvailableReposResult } from './types/github-repo.types';
import { GITHUB_AUTH_URL, GITHUB_TOKEN_URL, GITHUB_SCOPES } from './constants/github.constants';
import { GithubApiClient } from './github.client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class GithubService {
  constructor(
    private readonly config: ConfigService,
    @Inject(GITHUB_REPOSITORY)
    private readonly githubRepo: IGithubRepository,
    private readonly prisma: PrismaService,
  ) {}

  getAuthorizationUrl(userId: string): string {
    const clientId = this.config.get<string>('GITHUB_CLIENT_ID');
    const redirectUri = this.config.get<string>('GITHUB_REDIRECT_URI');
    const params = new URLSearchParams({
      client_id: clientId ?? '',
      redirect_uri: redirectUri ?? '',
      scope: GITHUB_SCOPES.join(' '),
      state: signOAuthState(this.config.get<string>('JWT_SECRET'), {
        userId,
        purpose: 'github',
      }),
    });
    return `${GITHUB_AUTH_URL}?${params.toString()}`;
  }

  async handleCallback(code: string, state: string): Promise<void> {
    const verified = verifyOAuthState(this.config.get<string>('JWT_SECRET'), state, 'github');
    if (!verified) {
      throw new Error('GitHub OAuth: invalid or expired state');
    }
    const userId = verified.userId;
    const clientId = this.config.get<string>('GITHUB_CLIENT_ID');
    const clientSecret = this.config.get<string>('GITHUB_CLIENT_SECRET');
    const redirectUri = this.config.get<string>('GITHUB_REDIRECT_URI');

    const response: AxiosResponse<GitHubTokenResponse> = await axios.post(
      GITHUB_TOKEN_URL,
      {
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      },
      {
        headers: { Accept: 'application/json' },
      },
    );

    const { access_token, refresh_token } = response.data;
    if (!access_token) {
      throw new Error('GitHub OAuth: no access token in response');
    }

    // Fetch GitHub user profile to cache username (and optional avatar) for profile displays.
    const userResponse: AxiosResponse<GitHubUser> = await axios.get('https://api.github.com/user', {
      headers: {
        Accept: 'application/vnd.github.v3+json',
        Authorization: `Bearer ${access_token}`,
      },
    });
    const login = userResponse.data?.login;
    const avatarUrl = userResponse.data?.avatar_url;

    const secret = this.getEncryptionSecret();
    await this.githubRepo.upsertAccount(userId, {
      accessToken: encrypt(access_token, secret),
      refreshToken: refresh_token ? encrypt(refresh_token, secret) : undefined,
      username: login ?? undefined,
      avatarUrl: avatarUrl ?? undefined,
    });

    if (login) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { githubUsername: login },
      });
    }
  }

  async getConnectionStatus(userId: string): Promise<{ connected: boolean }> {
    const account = await this.githubRepo.findAccountByUserId(userId);
    return { connected: !!account };
  }

  /**
   * Lists repositories the user can access (for linking to a Seam project).
   */
  async listAvailableRepositories(
    userId: string,
    options?: { query?: string; perPage?: number; page?: number },
  ): Promise<GitHubAvailableReposResult> {
    const accessToken = await this.getValidAccessToken(userId);
    const perPage = Math.min(Math.max(options?.perPage ?? 50, 1), 100);
    const page = Math.max(options?.page ?? 1, 1);

    const client = new GithubApiClient(accessToken);
    const { items: raw, hasNext } = await client.listUserRepositories({ perPage, page });

    const trimmedQuery = options?.query?.trim().toLowerCase();
    let items = raw.map((r) => ({
      id: r.id,
      fullName: r.full_name,
      name: r.name,
      htmlUrl: r.html_url.replace(/\/$/, ''),
      private: r.private,
      ownerLogin: r.owner.login,
      description: r.description ?? null,
    }));

    if (trimmedQuery) {
      items = items.filter(
        (r) =>
          r.fullName.toLowerCase().includes(trimmedQuery) ||
          r.name.toLowerCase().includes(trimmedQuery),
      );
    }

    return {
      items,
      page,
      perPage,
      total: items.length,
      isLast: !hasNext,
    };
  }

  async disconnect(userId: string): Promise<void> {
    await this.githubRepo.deleteAccountByUserId(userId);
  }

  /**
   * Returns decrypted access token for GitHub API calls.
   */
  async getValidAccessToken(userId: string): Promise<string> {
    const account = await this.githubRepo.findAccountByUserId(userId);
    if (!account) throw new Error('GitHub not connected');
    return decrypt(account.accessToken, this.getEncryptionSecret());
  }

  private getEncryptionSecret(): string {
    const secret = this.config.get<string>('TOKEN_ENCRYPTION_SECRET');
    if (!secret) {
      throw new Error('TOKEN_ENCRYPTION_SECRET is not configured');
    }
    return secret;
  }
}
