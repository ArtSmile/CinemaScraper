// Temporary diagnostics: which Apollo-related sources are reachable from GitHub-hosted runners
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const urls = [
  'https://www.apollokinas.lt/xml/Schedule/?area=1019&nrOfDays=3',
  'https://apollokinas.lt/xml/Schedule/?area=1019&nrOfDays=3',
  'https://www.apollokinas.lt/xml/TheatreAreas/',
  'https://www.apollokinas.lt/schedule',
  'https://www.apollokinas.lt/eng/schedule',
  'https://www.apollokinas.lt/websales/show/426500',
  'https://cinema.lt/kino-teatru-repertuaras-vilniuje',
  'https://cinema.lt/kino-teatro-apollo-kinas-akropolyje-repertuaras',
  'https://cinema.lt/filmai/as-busiu-rokis',
  'https://cinema.lt/.well-known/search?q=apollo',
  'https://cinema.lt/sitemap.xml',
  'https://www.apollokino.ee/xml/Schedule/?nrOfDays=1',
  'https://www.apollokino.lv/xml/Schedule/?nrOfDays=1',
];
for (const url of urls) {
  for (const accept of ['application/json', 'text/html']) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept } });
      const t = await r.text();
      const title = (t.match(/<title>([^<]*)/i) || [])[1] || '';
      console.log(
        `${r.status} ${accept.padEnd(16)} ${url} len=${t.length} server=${r.headers.get('server')} cf-mitigated=${r.headers.get('cf-mitigated')} title="${title.trim().slice(0, 60)}"`,
      );
    } catch (e) {
      console.log(`ERR ${url} ${e.message}`);
    }
  }
}
