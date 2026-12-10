import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { DownloadIcon } from "../components/icons.js";

const GITHUB_REPO = "RJ-SHANOO/Mezbaan";
const LATEST_RELEASE_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GitHubRelease {
  tag_name: string;
  html_url: string;
  assets: GitHubReleaseAsset[];
}

/**
 * P1-21's release.yml publishes signed Windows builds straight to GitHub
 * Releases — the only real distribution channel that exists today (no CDN
 * or web-server-hosted dist/; CLAUDE.md section 6 has no deployment target
 * chosen yet). This page reads the latest *published* release directly from
 * GitHub's public API — drafts never show up here, so a release only
 * appears once a human actually publishes it — and surfaces the Windows
 * installer. macOS/Linux are left out on purpose: no code signing is set up
 * for either yet, so there is nothing safe to link to.
 */
export function DownloadPage(): ReactElement {
  const releaseQuery = useQuery({
    queryKey: ["latest-desktop-release"],
    queryFn: async (): Promise<GitHubRelease> => {
      const response = await fetch(LATEST_RELEASE_URL, { headers: { Accept: "application/vnd.github+json" } });
      if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
      return (await response.json()) as GitHubRelease;
    },
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const windowsAsset = releaseQuery.data ? findWindowsInstaller(releaseQuery.data.assets) : undefined;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-white px-6 py-16 text-center">
      <span className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-purple text-white">
        <DownloadIcon className="h-8 w-8" />
      </span>
      <h1 className="text-3xl font-bold text-slate-900">Mezbaan Desktop</h1>
      <p className="mt-2 max-w-md text-slate-600">The POS and kitchen app for your branch. Works offline, and syncs automatically once you're back online.</p>

      <div className="mt-8 min-h-[88px]">
        {releaseQuery.isLoading && <p className="text-sm text-slate-400">Checking for the latest version…</p>}

        {releaseQuery.isError && (
          <div className="text-sm text-slate-500">
            <p>Couldn't check for the latest version right now.</p>
            <a href={`https://github.com/${GITHUB_REPO}/releases`} className="mt-2 inline-block font-medium text-brand-purple underline">
              Browse releases on GitHub
            </a>
          </div>
        )}

        {releaseQuery.data && !windowsAsset && (
          <div className="text-sm text-slate-500">
            <p>No Windows installer found in the latest release yet.</p>
            <a href={releaseQuery.data.html_url} className="mt-2 inline-block font-medium text-brand-purple underline">
              View release on GitHub
            </a>
          </div>
        )}

        {windowsAsset && releaseQuery.data && (
          <div className="flex flex-col items-center gap-3">
            <a
              href={windowsAsset.browser_download_url}
              className="inline-flex items-center gap-2 rounded-lg bg-brand-purple px-6 py-3 font-semibold text-white shadow-md transition hover:opacity-90"
            >
              <DownloadIcon className="h-5 w-5" />
              Download for Windows
            </a>
            <p className="text-xs text-slate-400">
              Version {releaseQuery.data.tag_name.replace(/^desktop-v/, "")} · {formatSize(windowsAsset.size)}
            </p>
          </div>
        )}
      </div>

      <p className="mt-10 text-xs text-slate-400">macOS and Linux builds are coming later.</p>
    </div>
  );
}

function findWindowsInstaller(assets: GitHubReleaseAsset[]): GitHubReleaseAsset | undefined {
  const installers = assets.filter((asset) => !asset.name.endsWith(".sig") && (asset.name.endsWith(".msi") || asset.name.endsWith(".exe")));
  return installers.find((asset) => asset.name.endsWith(".msi")) ?? installers[0];
}

function formatSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
