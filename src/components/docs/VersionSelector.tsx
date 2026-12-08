"use client";

import { useState, useRef, useEffect, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import { useTheme } from 'next-themes';
import {
  getProjectFromPath,
  getProjectVersions as getStaticProjectVersions,
  getVersionUrl,
} from '@/config/versions';
import { useSharedConfig, getVersionsForProject } from '@/hooks/useSharedConfig';
import { useClickOutside } from '@/hooks/useClickOutside';
import { useEscapeKey } from '@/hooks/useEscapeKey';
import { gtagEvent } from '@/components/GoogleAnalytics';

interface VersionSelectorProps {
  className?: string;
  isMobile?: boolean;
}

// The four navigation arms of handleVersionChange, in evaluation order. Used
// only as a bounded action label on the GA4 switch event — the fixed
// four-value set below, never the raw version key, branch slug, pathname,
// or resolved URL.
type VersionSwitchTarget = 'not_found' | 'external' | 'latest' | 'branch_deploy';

// Find the default version key for a given set of versions.
// Returns the key of the version marked isDefault, or 'latest' as a fallback.
function findDefaultVersionKey(versions: Array<{ key: string; isDefault?: boolean }>): string {
  const defaultVersion = versions.find(v => v.isDefault);
  return defaultVersion?.key ?? 'latest';
}

// Detect current version from hostname
function detectCurrentVersionKey(versions: Array<{ key: string; branch: string; isDev?: boolean; isDefault?: boolean }>): string {
  if (typeof window === 'undefined') return findDefaultVersionKey(versions);

  const hostname = window.location.hostname;

  // Production site = whichever version is marked as default for this project
  if (hostname === 'kubestellar.io' || hostname === 'www.kubestellar.io') {
    return findDefaultVersionKey(versions);
  }

  // Netlify branch deploys: {branch-slug}--{site-name}.netlify.app
  const branchDeployMatch = hostname.match(/^(.+)--[\w-]+\.netlify\.app$/);
  if (branchDeployMatch) {
    const branchSlug = branchDeployMatch[1];

    // Check for "main" branch deploy
    if (branchSlug === 'main') {
      return 'main';
    }

    // Check for deploy previews (deploy-preview-XXX)
    if (branchSlug.startsWith('deploy-preview-')) {
      return findDefaultVersionKey(versions);
    }

    // Match branch slug to version (e.g., docs-0-28-0 -> 0.28.0)
    for (const version of versions) {
      const versionBranchSlug = version.branch.replace(/\//g, '-').replace(/\./g, '-');
      if (branchSlug === versionBranchSlug) {
        return version.key;
      }
    }
  }

  // Default to whichever version is marked as default
  return findDefaultVersionKey(versions);
}

export function VersionSelector({ className = '', isMobile = false }: VersionSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [currentVersionKey, setCurrentVersionKey] = useState('latest');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  // Fetch dynamic config from production (always shows latest versions)
  const { config: sharedConfig } = useSharedConfig();

  // Detect current project from URL
  const currentProject = getProjectFromPath(pathname);
  const projectId = currentProject.id;

  // Get versions - prefer dynamic config, fall back to static
  const rawVersions = sharedConfig
    ? getVersionsForProject(sharedConfig, projectId)
    : getStaticProjectVersions(projectId);

  // Sort versions: default first, then dev, then rest by version number descending
  const versions = rawVersions.sort((a, b) => {
    if (a.isDefault && !b.isDefault) return -1;
    if (!a.isDefault && b.isDefault) return 1;
    if (a.isDev && !b.isDev) return -1;
    if (!a.isDev && b.isDev) return 1;
    // Sort by version number descending (legacy goes last)
    if (a.key === 'legacy') return 1;
    if (b.key === 'legacy') return -1;
    return b.key.localeCompare(a.key, undefined, { numeric: true });
  });

  // Detect current version from hostname on mount
  useEffect(() => {
    setCurrentVersionKey(detectCurrentVersionKey(versions));
  }, [versions]);

  // Get the label for the current version
  const currentVersion = versions.find(v => v.key === currentVersionKey);
  const currentVersionLabel = currentVersion?.label || currentProject.currentVersion;

  // Show project name for non-KubeStellar projects
  const showProjectName = projectId !== 'kubestellar';

  // Close dropdown when clicking outside
  const closeDropdown = useCallback(() => setIsOpen(false), []);
  useClickOutside(dropdownRef, closeDropdown);

  // Close dropdown on escape key
  useEscapeKey(closeDropdown);

  // Bounded usage signal for the version switch, mirroring the
  // docs_source_action_click convention: project_id is the fixed ProjectId
  // union and target_kind is the fixed VersionSwitchTarget set, so the event
  // stream can never grow a label per version or per page. Never the raw
  // version key, branch slug, or resolved URL — branch slugs would grow a
  // label per branch. The event rides the existing gtagEvent() helper, which
  // GoogleAnalytics already gates on isProductionDeploy(), keeping
  // preview/feature-branch traffic out.
  const trackVersionSwitch = (targetKind: VersionSwitchTarget) => {
    gtagEvent('docs_version_switch', {
      project_id: projectId,
      target_kind: targetKind,
    });
  };

  const handleVersionChange = (versionKey: string) => {
    setIsOpen(false);

    // Find the version info from our versions array (which uses shared config when available)
    const version = versions.find(v => v.key === versionKey);

    if (!version) {
      // Fallback to static config if version not found
      trackVersionSwitch('not_found');
      window.location.href = getVersionUrl(versionKey, pathname, projectId);
      return;
    }

    // If it has an external URL (like legacy), use that
    if (version.externalUrl) {
      trackVersionSwitch('external');
      window.location.href = version.externalUrl;
      return;
    }

    // Latest/default version uses production URL
    if (versionKey === 'latest' || version.isDefault) {
      trackVersionSwitch('latest');
      window.location.href = `https://kubestellar.io${pathname}`;
      return;
    }

    // Other versions use Netlify branch deploys
    // Netlify converts branch names: docs/kubestellar-mcp/0.5.0 -> docs-kubestellar-mcp-0-5-0
    trackVersionSwitch('branch_deploy');
    const branchSlug = version.branch.replace(/\//g, '-').replace(/\./g, '-');
    window.location.href = `https://${branchSlug}--kubestellar-docs.netlify.app${pathname}`;
  };

  if (isMobile) {
    // Mobile version - expandable list
    return (
      <div className={className}>
        <button
          onClick={() => setIsOpen(!isOpen)}
          className={`flex items-center justify-between w-full px-3 py-2 text-sm rounded-md transition-colors ${
            isDark
              ? 'text-gray-300 hover:bg-neutral-800'
              : 'text-gray-700 hover:bg-gray-100'
          }`}
        >
          <span className="flex items-center">
            <svg className="w-4 h-4 mr-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
            </svg>
            {showProjectName && <span className="font-medium mr-1">{currentProject.name}:</span>}
            Version: {currentVersionLabel}
          </span>
          <svg
            className={`w-4 h-4 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>

        {isOpen && (
          <div className="mt-1 ml-7 space-y-1">
            {versions.map(({ key, label, externalUrl }) => {
              const isCurrentVersion = key === currentVersionKey;
              const isExternal = !!externalUrl;
              return (
                <button
                  key={key}
                  onClick={() => handleVersionChange(key)}
                  className={`block w-full text-left px-3 py-2 text-sm rounded-md transition-colors ${
                    isCurrentVersion
                      ? isDark
                        ? 'bg-neutral-800 text-white font-medium'
                        : 'bg-gray-100 text-gray-900 font-medium'
                      : isDark
                        ? 'text-gray-400 hover:bg-neutral-800 hover:text-gray-200'
                        : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                  }`}
                >
                  {label}
                  {isExternal && (
                    <svg className="w-3 h-3 ml-1 inline-block" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // Desktop version - dropdown
  return (
    <div className={`relative ${className}`} ref={dropdownRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={`flex items-center gap-1 text-xs font-mono px-2 py-1.5 rounded-md transition-colors cursor-pointer ${
          isDark
            ? 'text-gray-400 bg-neutral-800/50 hover:bg-neutral-700 hover:text-gray-200'
            : 'text-gray-600 bg-gray-100 hover:bg-gray-200 hover:text-gray-900'
        }`}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={`Select ${currentProject.name} documentation version`}
      >
        {showProjectName && <span className="font-semibold">{currentProject.name}</span>}
        <span>{currentVersionLabel}</span>
        <svg
          className={`w-3 h-3 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {isOpen && (
        <div
          className={`absolute top-full right-0 mt-1 w-44 max-h-80 overflow-y-auto rounded-md shadow-lg border z-50 ${
            isDark
              ? 'bg-neutral-900 border-neutral-700'
              : 'bg-white border-gray-200'
          }`}
          role="listbox"
          aria-label={`${currentProject.name} documentation versions`}
        >
          <div className="py-1">
            {versions.map(({ key, label, externalUrl }) => {
              const isCurrentVersion = key === currentVersionKey;
              const isExternal = !!externalUrl;

              return (
                <button
                  key={key}
                  onClick={() => handleVersionChange(key)}
                  className={`flex items-center justify-between w-full text-left px-3 py-2 text-sm transition-colors ${
                    isCurrentVersion
                      ? isDark
                        ? 'bg-neutral-800 text-white font-medium'
                        : 'bg-gray-100 text-gray-900 font-medium'
                      : isDark
                        ? 'text-gray-300 hover:bg-neutral-800'
                        : 'text-gray-700 hover:bg-gray-50'
                  }`}
                  role="option"
                  aria-selected={isCurrentVersion}
                >
                  <span>{label}</span>
                  {isExternal && (
                    <svg className="w-3 h-3 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
