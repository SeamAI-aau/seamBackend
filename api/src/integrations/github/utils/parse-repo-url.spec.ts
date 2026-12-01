import { parseGitHubRepoUrl } from './parse-repo-url';

describe('parseGitHubRepoUrl', () => {
  it.each([
    ['https://github.com/acme/app', 'acme', 'app'],
    ['http://github.com/acme/app', 'acme', 'app'],
    ['https://www.github.com/acme/app/', 'acme', 'app'],
    ['  https://github.com/acme/app.git  ', 'acme', 'app'],
    ['https://GitHub.com/Acme/My.Repo.git/', 'Acme', 'My.Repo'],
  ])('parses %s', (url, owner, repo) => {
    expect(parseGitHubRepoUrl(url)).toEqual({ owner, repo });
  });

  it.each([
    'https://gitlab.com/acme/app',
    'https://github.com/acme',
    'https://github.com/acme/app/tree/main',
    'not a url',
    '',
  ])('throws for %p', (url) => {
    expect(() => parseGitHubRepoUrl(url)).toThrow(/Invalid GitHub repo URL/);
  });
});
