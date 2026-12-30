import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const configPath = path.join(rootDir, 'profile', 'config.json');
const outputDir = path.join(rootDir, 'profile', 'data');
const outputPath = path.join(outputDir, 'github.json');

const LEVEL_MAP = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

function computeStreaks(days) {
  let longest = { length: 0, start: null, end: null };
  let runLength = 0;
  let runStart = null;

  for (const day of days) {
    if (day.count > 0) {
      if (runLength === 0) runStart = day.date;
      runLength += 1;
      if (runLength > longest.length) {
        longest = { length: runLength, start: runStart, end: day.date };
      }
    } else {
      runLength = 0;
      runStart = null;
    }
  }

  let current = { length: 0, start: null, end: null };
  let idx = days.length - 1;
  // Allow today to be 0 if yesterday has activity (streak is still active today).
  if (idx >= 0 && days[idx].count === 0) {
    idx -= 1;
  }
  if (idx >= 0 && days[idx].count > 0) {
    const end = days[idx].date;
    let start = end;
    let length = 0;
    while (idx >= 0 && days[idx].count > 0) {
      start = days[idx].date;
      length += 1;
      idx -= 1;
    }
    current = { length, start, end };
  }

  return { currentStreak: current, longestStreak: longest };
}

async function main() {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  if (!token) {
    console.log('No GITHUB_TOKEN set — skipping GitHub API fetch (render will use sample data).');
    return;
  }

  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const username = config.username;

  const query = `
    query($login: String!) {
      user(login: $login) {
        followers {
          totalCount
        }
        contributionsCollection {
          totalCommitContributions
          restrictedContributionsCount
          totalPullRequestContributions
          totalIssueContributions
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
                contributionLevel
              }
            }
          }
        }
        repositories(
          first: 100
          ownerAffiliations: OWNER
          isFork: false
          privacy: PUBLIC
          orderBy: { field: UPDATED_AT, direction: DESC }
        ) {
          totalCount
          nodes {
            stargazerCount
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node {
                  name
                  color
                }
              }
            }
          }
        }
      }
    }
  `;

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': `${username}-profile-cards`,
    },
    body: JSON.stringify({ query, variables: { login: username } }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub GraphQL API error (${res.status}): ${body}`);
  }

  const payload = await res.json();
  if (payload.errors?.length) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(payload.errors)}`);
  }

  const user = payload.data?.user;
  if (!user) {
    throw new Error(`GitHub user "${username}" not found.`);
  }

  const cc = user.contributionsCollection;
  const calendar = [];
  for (const week of cc.contributionCalendar.weeks || []) {
    for (const day of week.contributionDays || []) {
      calendar.push({
        date: day.date,
        count: day.contributionCount,
        level: LEVEL_MAP[day.contributionLevel] ?? 0,
      });
    }
  }

  const { currentStreak, longestStreak } = computeStreaks(calendar);

  let stars = 0;
  const langMap = new Map();
  for (const repo of user.repositories.nodes || []) {
    stars += repo.stargazerCount || 0;
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node?.name;
      if (!name) continue;
      const prev = langMap.get(name) || { name, bytes: 0, color: edge.node?.color || null };
      prev.bytes += edge.size || 0;
      langMap.set(name, prev);
    }
  }

  const languages = [...langMap.values()].sort((a, b) => b.bytes - a.bytes);

  const data = {
    fetchedAt: new Date().toISOString(),
    username,
    stats: {
      commits: (cc.totalCommitContributions || 0) + (cc.restrictedContributionsCount || 0),
      prs: cc.totalPullRequestContributions || 0,
      issues: cc.totalIssueContributions || 0,
      stars,
      repos: user.repositories.totalCount || 0,
      followers: user.followers?.totalCount || 0,
    },
    languages,
    totalContributions: cc.contributionCalendar.totalContributions || 0,
    currentStreak,
    longestStreak,
    calendar,
  };

  await mkdir(outputDir, { recursive: true });
  await writeFile(outputPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  console.log(`Saved GitHub data for @${username} to profile/data/github.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
