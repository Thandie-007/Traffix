/**
 * Links between the three TRAFFIX sites.
 * Local development runs each on its own port; a deployment serves them as
 * paths on one domain: / (home), /monitor/ and /engineer/.
 */
export type Site = 'home' | 'monitor' | 'engineer'

const DEV_PORTS: Record<Site, string> = { home: '5175', monitor: '5173', engineer: '5174' }
const PATHS: Record<Site, string> = { home: '/', monitor: '/monitor/', engineer: '/engineer/' }

export function siteHref(site: Site, hash = '', search = ''): string {
  const url = new URL(window.location.href)
  if (Object.values(DEV_PORTS).includes(url.port)) {
    url.port = DEV_PORTS[site]
    url.pathname = '/'
  } else {
    url.pathname = PATHS[site]
  }
  url.search = search
  url.hash = hash
  return url.toString()
}

/** Where each role starts. Field monitors capture; everyone else reviews and manages. */
export function homeSiteFor(role: string): Exclude<Site, 'home'> {
  return role === 'field_monitor' ? 'monitor' : 'engineer'
}
