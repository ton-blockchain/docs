/*─────────────────────────────────────────────────────────────────────────────╗
│                                  IMPORTANT:                                  │
│  Run this script from the root of the docs, not from the scripts directory!  │
╞══════════════════════════════════════════════════════════════════════════════╡
│  This is a pre-build script that either runs fast important checks or        │
│  augments source code or .mdx contents for the build.                        │
│  Prerequisite for the build, must always run before it starts.               │
│                                                                              │
│  Command to run the script:                                                  │
│  $ node scripts/pre-build.mjs                                                │
╚─────────────────────────────────────────────────────────────────────────────*/

// Common utils
import {
  $,
  ansiGreen,
  isGitHubPagesBuild,
  isVercelBuild,
  isCloudflarePagesBuild,
  isLocalBuild,
} from './common.mjs';

const main = () => {
  const pfx = 'pre-build:';
  console.log(
    pfx,
    'build type is —',
    isLocalBuild
      ? 'local'
      : isVercelBuild
        ? 'vercel'
        : isGitHubPagesBuild
          ? 'github'
          : isCloudflarePagesBuild
            ? 'cloudflare'
            : 'unknown',
  );
  const scripts = [
    'check:types',
    'check:openapi',
    'check:links',
    'check:navigation',
    'check:redirects',
  ];
  let failed = false;
  for (const script of scripts) {
    // TODO(novusnota): remove when/if wip-docs-tool becomes available on npm
    if ((isCloudflarePagesBuild || isVercelBuild) && script === 'check:links') {
      console.log(pfx, `skipping ${script} on Cloudflare and Vercel`);
      continue;
    }
    console.log(pfx, `running ${script}...`);
    if (!$(`npm run ${script}`).ok) {
      failed = true;
      continue;
    }
  }
  if (failed) {
    process.exit(1);
  } else {
    console.log(pfx, ansiGreen('great success!'));
  }
};

main();
