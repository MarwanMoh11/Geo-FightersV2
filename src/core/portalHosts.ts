/** Only hostnames belong in these checks. A referring page's path or query
 * may itself contain the name of an arcade or a developer deployment. */
const portalFamily =
  /(^|\.)(crazygames(?:-games)?|1001juegos|jeuxjeuxjeux|speelspelletjes|1001hry|1001pelit|1001spiele|1001giochi|1001jogos)\.(?:com|com\.br|co\.uk|[a-z]{2,4})$/i;
const distribution =
  /(^|\.)(poki(?:-gdn)?\.com|gamedistribution\.com|itch\.(io|zone)|hwcdn\.net|netlify\.app|onrender\.com|github\.io|vercel\.app|hf\.space)$/i;
const localHost =
  /^(?:localhost|\[::1\]|0\.0\.0\.0|(?:127|10)(?:\.\d{1,3}){3}|(?:192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2})$/i;

export function isPortalFamily(host: string) {
  return portalFamily.test(host);
}

export function allowsGameHost(host: string, customHosts = '') {
  const name = host.toLowerCase();
  return (
    localHost.test(name) ||
    isPortalFamily(name) ||
    distribution.test(name) ||
    customHosts.split(',').some((entry) => !!entry.trim() && entry.trim().toLowerCase() === name)
  );
}

export function frameHosts(locationHost: string, ancestors: string[]) {
  const hosts = [locationHost];
  for (const url of ancestors) {
    try {
      const { protocol, hostname } = new URL(url);
      if (protocol === 'http:' || protocol === 'https:') hosts.push(hostname);
    } catch {
      // Sandboxed frames can report an opaque origin.
    }
  }
  return hosts;
}
