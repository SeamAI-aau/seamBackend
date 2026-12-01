import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

type Ctor<T> = new () => T;
async function check<T extends object>(cls: Ctor<T>, plain: unknown) {
  const obj = plainToInstance(cls, plain);
  const errors = await validate(obj, { whitelist: true, forbidNonWhitelisted: true });
  return { obj, props: errors.map((e) => e.property) };
}
const UUID = '123e4567-e89b-42d3-a456-426614174000';
const valid = async (cls: Ctor<object>, p: unknown) => (await check(cls, p)).props.length === 0;

import { GitHubAvailableRepoDto, GitHubAvailableReposResponseDto } from './github/dto/github-available-repo-response.dto';
import { GitHubAvailableReposQueryDto } from './github/dto/github-available-repos-query.dto';
import { GithubWebhookSetupDto } from './github/dto/github-webhook-setup.dto';
import { LinkRepoDto } from './github/dto/link-repo.dto';
import { JiraAvailableProjectDto, JiraAvailableProjectsResponseDto } from './jira/dto/jira-available-project-response.dto';
import { JiraAvailableProjectsQueryDto } from './jira/dto/jira-available-projects-query.dto';
import { JiraTransitionIssueDto } from './jira/dto/jira-transition.dto';
import { LinkJiraProjectDto } from './jira/dto/link-jira-project.dto';
import type { JiraConnectionStatusDto } from './jira/dto/jira-connection-status.dto';

describe('integrations DTOs', () => {
  describe('github', () => {
    it('response classes instantiate', () => {
      const repo = plainToInstance(GitHubAvailableRepoDto, { id: 1, fullName: 'a/b', name: 'b', htmlUrl: 'u', private: false, ownerLogin: 'a', description: null });
      const list = plainToInstance(GitHubAvailableReposResponseDto, { items: [repo], page: 1, perPage: 30, total: 1, isLast: true });
      const hook = plainToInstance(GithubWebhookSetupDto, { payloadUrl: 'u', secretConfigured: true, contentType: 'json', events: ['push'], instructions: 'i' });
      expect(list.items[0].fullName).toBe('a/b');
      expect(hook.events).toEqual(['push']);
    });

    describe('GitHubAvailableReposQueryDto', () => {
      it('transforms numbers', async () => {
        expect((await check(GitHubAvailableReposQueryDto, { perPage: '50', page: '2' })).obj).toMatchObject({ perPage: 50, page: 2 });
      });
      it.each([
        [{}, true],
        [{ query: 'x', perPage: '100', page: '1' }, true],
        [{ query: '' }, false],
        [{ query: 'q'.repeat(200) }, true],
        [{ query: 'q'.repeat(201) }, false],
        [{ query: 'q'.repeat(200) }, true],
        [{ query: 'q'.repeat(201) }, false],
        [{ query: 1 }, false],
        [{ perPage: '0' }, false],
        [{ perPage: '101' }, false],
        [{ page: '0' }, false],
        [{ page: '1.5' }, false],
        [{ foo: 1 }, false],
      ])('%j -> valid=%s', async (p, ok) => expect(await valid(GitHubAvailableReposQueryDto, p)).toBe(ok));
    });

    describe('LinkRepoDto', () => {
      it.each([
        [{ repoUrl: 'https://github.com/owner/repo' }, true],
        [{ repoUrl: 'http://github.com/owner/repo/' }, true],
        [{ repoUrl: 'https://GitHub.com/Owner/Repo' }, true],
        [{}, false],
        [{ repoUrl: 'https://github.com/owner' }, false],
        [{ repoUrl: 'https://github.com/owner/repo/tree/main' }, false],
        [{ repoUrl: 'https://gitlab.com/owner/repo' }, false],
        [{ repoUrl: 'github.com/owner/repo' }, false],
        [{ repoUrl: 'https://evilgithub.com/owner/repo' }, false],
        [{ repoUrl: 5 }, false],
        [{ repoUrl: 'https://github.com/o/r', x: 1 }, false],
      ])('%j -> valid=%s', async (p, ok) => expect(await valid(LinkRepoDto, p)).toBe(ok));
    });
  });

  describe('jira', () => {
    it('response classes and interface instantiate', () => {
      const proj = plainToInstance(JiraAvailableProjectDto, { id: '1', key: 'P', name: 'n', projectTypeKey: null, avatarUrl: null });
      const list = plainToInstance(JiraAvailableProjectsResponseDto, { items: [proj], startAt: 0, maxResults: 50, total: 1, isLast: true });
      const status: JiraConnectionStatusDto = { connected: true };
      expect(list.items[0].key).toBe('P');
      expect(status.connected).toBe(true);
    });

    describe('JiraAvailableProjectsQueryDto', () => {
      it('transforms numbers', async () => {
        expect((await check(JiraAvailableProjectsQueryDto, { maxResults: '10', startAt: '0' })).obj).toMatchObject({ maxResults: 10, startAt: 0 });
      });
      it.each([
        [{}, true],
        [{ query: 'p', maxResults: '100', startAt: '0' }, true],
        [{ query: '' }, false],
        [{ maxResults: '0' }, false],
        [{ maxResults: '101' }, false],
        [{ startAt: '-1' }, false],
        [{ startAt: '1.5' }, false],
        [{ startAt: 'x' }, false],
        [{ foo: 1 }, false],
      ])('%j -> valid=%s', async (p, ok) => expect(await valid(JiraAvailableProjectsQueryDto, p)).toBe(ok));
    });

    describe('JiraTransitionIssueDto', () => {
      it.each([[{ transitionId: '21' }, true], [{ transitionId: '1'.repeat(64) }, true], [{ transitionId: '1'.repeat(65) }, false], [{}, false], [{ transitionId: '' }, false], [{ transitionId: 21 }, false], [{ transitionId: '1', x: 1 }, false]])(
        '%j -> valid=%s', async (p, ok) => expect(await valid(JiraTransitionIssueDto, p)).toBe(ok));
    });

    describe('LinkJiraProjectDto', () => {
      it.each([[{ projectKey: 'PROJ' }, true], [{ projectKey: 'K'.repeat(64) }, true], [{ projectKey: 'K'.repeat(65) }, false], [{}, false], [{ projectKey: '' }, false], [{ projectKey: 1 }, false], [{ projectKey: 'P', x: 1 }, false]])(
        '%j -> valid=%s', async (p, ok) => expect(await valid(LinkJiraProjectDto, p)).toBe(ok));
      it('uses custom message', async () => {
        const errs = await validate(plainToInstance(LinkJiraProjectDto, { projectKey: '' }));
        expect(Object.values(errs[0].constraints!)).toContain('projectKey is required');
      });
    });
  });
});
