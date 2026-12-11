// Where to find the reader (scripts/speak.py of the read-aloud plugin).
// Pure: no claude-code imports, so tests can call it directly.

/** Join path parts with one separator, keeping the first part's style. */
export function joinPath(...parts: string[]): string {
  const sep = parts[0]?.includes('\\') && !parts[0]?.includes('/') ? '\\' : '/'
  return parts
    .filter(p => p !== '')
    .map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, '')))
    .join(sep)
}

/** Drop "x/.." pairs so the path reads plainly in a toast. */
export function tidyPath(p: string): string {
  const sep = p.includes('\\') && !p.includes('/') ? '\\' : '/'
  const out: string[] = []
  for (const part of p.split(/[\\/]/)) {
    if (part === '..' && out.length > 1 && out[out.length - 1] !== '..') out.pop()
    else if (part !== '.') out.push(part)
  }
  return out.join(sep)
}

/**
 * Places speak.py may live, best first.
 *
 * 1. This repo: the mod sits at <repo>/mods/read-aloud-controls, the reader
 *    at <repo>/scripts/speak.py (a folder marketplace, or a clone).
 * 2. The installed read-aloud plugin, from installed_plugins.json.
 * 3. The claude-read-aloud marketplace folder, from known_marketplaces.json.
 */
export function speakCandidates(o: {
  pluginRoot: string
  installedPlugins?: unknown
  knownMarketplaces?: unknown
}): string[] {
  const out: string[] = []
  const add = (p: unknown) => {
    if (typeof p === 'string' && p && !out.includes(p)) out.push(p)
  }
  if (o.pluginRoot) add(tidyPath(joinPath(o.pluginRoot, '..', '..', 'scripts', 'speak.py')))

  const installed = o.installedPlugins as { plugins?: Record<string, unknown> } | undefined
  const entries = installed?.plugins?.['read-aloud@claude-read-aloud']
  if (Array.isArray(entries)) {
    for (const x of entries) {
      const dir = (x as { installPath?: unknown })?.installPath
      if (typeof dir === 'string' && dir) add(joinPath(dir, 'scripts', 'speak.py'))
    }
  }

  const known = o.knownMarketplaces as Record<string, { installLocation?: unknown }> | undefined
  const loc = known?.['claude-read-aloud']?.installLocation
  if (typeof loc === 'string' && loc) add(joinPath(loc, 'scripts', 'speak.py'))
  return out
}
