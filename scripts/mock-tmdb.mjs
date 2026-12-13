// Faux TMDB, pour les tests et pour essayer l'interface sans clé (npm run mock).
// Les données sont un petit échantillon ; les affiches sont générées en SVG.
import http from 'node:http';

// [media, id, titre, titre original, année, genres TMDB, pays, langue, note, votes, mots-clés, résumé]
const RAW = [
  ['movie', 496243, 'Parasite', '기생충', 2019, [35, 53, 18], 'KR', 'ko', 8.5, 18000, ['class differences', 'dark comedy', 'family'], "Toute la famille de Ki-taek est au chômage. Le fils se fait recommander pour donner des cours chez les Park, une famille richissime."],
  ['movie', 666277, 'Past Lives', 'Past Lives', 2023, [18, 10749], 'KR', 'ko', 7.8, 2100, ['first love', 'childhood friends', 'immigration'], "Nora et Hae Sung, amis d'enfance à Séoul, se retrouvent vingt ans plus tard à New York pour une semaine décisive."],
  ['movie', 705996, 'Decision to Leave', '헤어질 결심', 2022, [80, 18, 10749, 9648], 'KR', 'ko', 7.3, 1300, ['detective', 'femme fatale', 'slow burn'], "Un inspecteur enquête sur la mort suspecte d'un homme et tombe sous le charme de sa veuve."],
  ['movie', 290098, 'Mademoiselle', '아가씨', 2016, [53, 18, 10749], 'KR', 'ko', 8.2, 4000, ['con artist', 'erotic', 'twist'], "Corée, années 1930. Une jeune servante est engagée au service d'une riche Japonaise, mais elle cache un secret."],
  ['movie', 491584, 'Burning', '버닝', 2018, [9648, 18, 53], 'KR', 'ko', 7.4, 1600, ['mystery', 'jealousy', 'based on short story'], "Jongsu retrouve Haemi, une ancienne voisine, puis rencontre Ben, un homme riche et mystérieux."],
  ['movie', 396535, 'Dernier train pour Busan', '부산행', 2016, [28, 27, 53], 'KR', 'ko', 7.8, 8000, ['zombie', 'train', 'survival'], "Un virus se répand en Corée. Les passagers d'un train pour Busan doivent survivre jusqu'à la gare."],
  ['movie', 670, 'Old Boy', '올드보이', 2003, [18, 53, 9648, 28], 'KR', 'ko', 8.3, 9000, ['revenge', 'imprisonment', 'twist'], 'Enfermé quinze ans sans savoir pourquoi, un homme est soudain relâché et cherche son geôlier.'],
  ['movie', 581734, 'Nomadland', 'Nomadland', 2020, [18], 'US', 'en', 7.3, 3500, ['road movie', 'van life'], "Après la crise, une femme prend la route dans son van et rejoint les nomades de l'Ouest américain."],
  ['movie', 372058, 'Your Name.', '君の名は。', 2016, [16, 10749, 18], 'JP', 'ja', 8.5, 11000, ['body swap', 'comet', 'anime'], 'Deux adolescents que tout sépare échangent leurs corps dans leurs rêves.'],
  ['movie', 129, 'Le Voyage de Chihiro', '千と千尋の神隠し', 2001, [16, 10751, 14], 'JP', 'ja', 8.5, 16000, ['spirit', 'bathhouse', 'coming of age'], "Chihiro, dix ans, se retrouve dans un monde peuplé d'esprits où ses parents ont été changés en cochons."],
  ['movie', 194, "Le Fabuleux Destin d'Amélie Poulain", "Le Fabuleux Destin d'Amélie Poulain", 2001, [35, 10749], 'FR', 'fr', 7.9, 11000, ['paris', 'whimsical', 'shyness'], 'Amélie, serveuse à Montmartre, décide de faire le bonheur des autres en secret.'],
  ['movie', 27205, 'Inception', 'Inception', 2010, [28, 878, 12], 'US', 'en', 8.4, 37000, ['dream', 'heist', 'subconscious'], "Dom Cobb vole des secrets dans les rêves. On lui propose l'inverse : implanter une idée."],
  ['movie', 157336, 'Interstellar', 'Interstellar', 2014, [12, 18, 878], 'US', 'en', 8.4, 35000, ['space travel', 'time dilation', 'father daughter'], "La Terre se meurt. Une équipe d'explorateurs traverse un trou de ver pour trouver une nouvelle planète."],
  ['movie', 680, 'Pulp Fiction', 'Pulp Fiction', 1994, [53, 80], 'US', 'en', 8.5, 28000, ['nonlinear timeline', 'gangsters'], "L'odyssée sanglante de petits malfrats dans la jungle de Hollywood."],
  ['movie', 438631, 'Dune', 'Dune', 2021, [878, 12], 'US', 'en', 7.8, 13000, ['desert', 'messiah', 'based on novel'], "Paul Atréides part sur Arrakis, la planète la plus dangereuse de l'univers."],
  ['movie', 1018, 'Mulholland Drive', 'Mulholland Dr.', 2001, [53, 18, 9648], 'US', 'en', 7.8, 6000, ['dream', 'hollywood', 'amnesia'], "Une jeune actrice arrive à Los Angeles et rencontre une femme amnésique après un accident."],
  ['tv', 94796, 'Crash Landing on You', '사랑의 불시착', 2019, [35, 18], 'KR', 'ko', 8.7, 1900, ['romance', 'north korea', 'paragliding'], "Une héritière sud-coréenne atterrit en parapente en Corée du Nord et y rencontre un officier."],
  ['tv', 93405, 'Squid Game', '오징어 게임', 2021, [10759, 9648, 18], 'KR', 'ko', 7.8, 15000, ['survival', 'debt', 'deadly game'], "Des centaines de joueurs criblés de dettes acceptent de participer à des jeux d'enfants mortels."],
  ['tv', 96648, 'Our Beloved Summer', '그 해 우리는', 2021, [18, 35], 'KR', 'ko', 8.4, 500, ['romance', 'documentary', 'exes'], "Dix ans après leur rupture, deux anciens amoureux sont réunis par le succès d'un documentaire tourné au lycée."],
  ['tv', 135157, 'Extraordinary Attorney Woo', '이상한 변호사 우영우', 2022, [18, 35], 'KR', 'ko', 8.5, 600, ['lawyer', 'autism', 'romance'], 'Une jeune avocate autiste au talent hors norme fait ses débuts dans un grand cabinet de Séoul.'],
  ['tv', 1396, 'Breaking Bad', 'Breaking Bad', 2008, [18, 80], 'US', 'en', 8.9, 14000, ['drug dealer', 'teacher', 'cancer'], 'Un professeur de chimie atteint d\'un cancer se lance dans la fabrication de méthamphétamine.'],
  ['tv', 70523, 'Dark', 'Dark', 2017, [80, 18, 9648, 10765], 'DE', 'de', 8.4, 6500, ['time travel', 'small town', 'missing child'], "La disparition de deux enfants révèle les secrets de quatre familles d'une petite ville allemande."],
  ['tv', 66732, 'Stranger Things', 'Stranger Things', 2016, [10765, 9648, 10759], 'US', 'en', 8.6, 17000, ['1980s', 'supernatural', 'friendship'], "Dans une petite ville des années 80, un garçon disparaît et une fillette aux pouvoirs étranges apparaît."],
  ['tv', 100088, 'The Last of Us', 'The Last of Us', 2023, [18, 10765], 'US', 'en', 8.6, 5000, ['post-apocalyptic', 'based on video game'], "Vingt ans après l'effondrement, Joel doit faire traverser les États-Unis à Ellie, peut-être l'espoir de l'humanité."],
  ['tv', 87108, 'Chernobyl', 'Chernobyl', 2019, [18], 'GB', 'en', 8.7, 6000, ['nuclear disaster', 'history'], "La catastrophe nucléaire d'avril 1986 et les sacrifices de ceux qui ont sauvé l'Europe."],
  ['tv', 46648, 'True Detective', 'True Detective', 2014, [18, 80, 9648], 'US', 'en', 8.3, 3500, ['detective', 'serial killer', 'louisiana'], 'Deux inspecteurs de Louisiane traquent un tueur pendant dix-sept ans.'],
  ['movie', 693134, 'Dune : Deuxième partie', 'Dune: Part Two', 2024, [878, 12], 'US', 'en', 8.2, 6000, ['desert', 'messiah', 'based on novel'], "Paul Atréides s'unit aux Fremen pour venger sa famille."],
];

// Plateformes (identifiants TMDB réels) et classifications françaises d'une partie des titres.
const PROVIDERS = [
  { provider_id: 8, provider_name: 'Netflix', logo_path: '/mock/logo-netflix.svg', display_priorities: { FR: 1 } },
  { provider_id: 119, provider_name: 'Amazon Prime Video', logo_path: '/mock/logo-prime.svg', display_priorities: { FR: 2 } },
  { provider_id: 337, provider_name: 'Disney Plus', logo_path: '/mock/logo-disney.svg', display_priorities: { FR: 3 } },
  { provider_id: 381, provider_name: 'Canal+', logo_path: '/mock/logo-canal.svg', display_priorities: { FR: 4 } },
  { provider_id: 1796, provider_name: 'Netflix Standard with Ads', logo_path: '/mock/logo-netflix.svg', display_priorities: { FR: 9 } },
];
const providersOf = (t, i) => (i % 2 === 0 ? [8] : [381]).concat(i % 3 === 0 ? [337] : []);
const CERTS = { 670: '16', 491584: '12', 496243: '12', 396535: '12', 680: '16', 290098: '16', 129: 'U', 372058: 'U', 194: 'U', 93405: '16', 1396: '16', 66732: '12' };
const FR_ORDER = ['U', '10', '12', '16', '18'];
// Sorties à venir (dates mobiles) pour la rangée « Bientôt ».
const SOON = [1, 2, 3, 4].map((n) => ({ id: 990000 + n, title: `Film à venir n° ${n} (exemple)`, date: new Date(Date.now() + n * 9 * 86_400_000).toISOString().slice(0, 10) }));

const COLORS = ['#7a2e3b', '#2e4f7a', '#2e7a5c', '#6b4f8f', '#8f6b2e', '#2e6f7a', '#7a4a2e', '#4f2e7a'];

const titles = RAW.map(([media, id, title, original, year, genre_ids, country, lang, vote, votes, keywords, overview], i) => ({
  media,
  id,
  title,
  original,
  year,
  genre_ids,
  country,
  lang,
  vote,
  votes,
  keywords,
  overview,
  color: COLORS[i % COLORS.length],
  providers: providersOf(null, i),
  cert: CERTS[id] || null,
}));
const byKey = new Map(titles.map((t) => [`${t.media}:${t.id}`, t]));
const KEYWORDS = [...new Set(titles.flatMap((t) => t.keywords))].map((name, i) => ({ id: 9000 + i, name }));
const PEOPLE = [
  { id: 21684, name: 'Bong Joon-ho', dept: 'Directing', works: ['movie:496243'] },
  { id: 10099, name: 'Park Chan-wook', dept: 'Directing', works: ['movie:705996', 'movie:290098', 'movie:670'] },
  { id: 20738, name: 'Song Kang-ho', dept: 'Acting', works: ['movie:496243'] },
  { id: 1245123, name: 'Hyun Bin', dept: 'Acting', works: ['tv:94796'] },
  { id: 1245124, name: 'Son Ye-jin', dept: 'Acting', works: ['tv:94796'] },
  { id: 525, name: 'Christopher Nolan', dept: 'Directing', works: ['movie:27205', 'movie:157336'] },
];

function result(t) {
  const base = {
    id: t.id,
    media_type: t.media,
    overview: t.overview,
    poster_path: `/mock/poster-${t.media}-${t.id}.svg`,
    backdrop_path: `/mock/backdrop-${t.media}-${t.id}.svg`,
    genre_ids: t.genre_ids,
    original_language: t.lang,
    vote_average: t.vote,
    vote_count: t.votes,
    popularity: t.votes / 20,
    adult: false,
  };
  return t.media === 'tv'
    ? { ...base, name: t.title, original_name: t.original, first_air_date: `${t.year}-03-01`, origin_country: [t.country] }
    : { ...base, title: t.title, original_title: t.original, release_date: `${t.year}-05-15` };
}

function detail(t) {
  const r = result(t);
  const people = PEOPLE.filter((p) => p.works.includes(`${t.media}:${t.id}`));
  const cast = people.filter((p) => p.dept === 'Acting').map((p, i) => ({ id: p.id, name: p.name, character: `Rôle ${i + 1}`, profile_path: null }));
  const recs = titles.filter((x) => x !== t && (x.country === t.country || x.genre_ids.some((g) => t.genre_ids.includes(g)))).slice(0, 10).map(result);
  const d = {
    ...r,
    genres: t.genre_ids.map((id) => ({ id, name: String(id) })),
    production_countries: [{ iso_3166_1: t.country }],
    tagline: '',
    keywords: t.media === 'tv' ? { results: t.keywords.map((name) => KEYWORDS.find((k) => k.name === name)) } : { keywords: t.keywords.map((name) => KEYWORDS.find((k) => k.name === name)) },
    videos: { results: [{ site: 'YouTube', key: 'dQw4w9WgXcQ', type: 'Trailer', official: true, name: 'Bande-annonce' }] },
    images: { logos: [] },
    recommendations: { results: recs },
    similar: { results: [] },
    'watch/providers': { results: { FR: { link: 'https://www.themoviedb.org', flatrate: t.providers.map((id) => PROVIDERS.find((p) => p.provider_id === id)) } } },
    external_ids: { imdb_id: `tt${String(t.id).padStart(7, '0')}` },
  };
  if (t.id === 438631 || t.id === 693134) d.belongs_to_collection = { id: 726871, name: 'Dune - Saga' };
  if (t.media === 'tv') {
    d.number_of_seasons = 2;
    d.number_of_episodes = 16;
    d.seasons = [1, 2].map((n) => ({ season_number: n, episode_count: 8, air_date: `${t.year + n - 1}-03-01` }));
    d.episode_run_time = [60];
    d.created_by = people.filter((p) => p.dept === 'Directing').map((p) => ({ id: p.id, name: p.name }));
    d.aggregate_credits = { cast: cast.map((c) => ({ ...c, roles: [{ character: c.character }] })) };
    d.content_ratings = { results: t.cert ? [{ iso_3166_1: 'FR', rating: t.cert }] : [] };
  } else {
    d.runtime = 118;
    d.credits = { cast, crew: people.filter((p) => p.dept === 'Directing').map((p) => ({ id: p.id, name: p.name, job: 'Director' })) };
    d.release_dates = { results: t.cert ? [{ iso_3166_1: 'FR', release_dates: [{ certification: t.cert, type: 3 }] }] : [] };
  }
  return d;
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function discover(media, p) {
  let list = titles.filter((t) => t.media === media);
  const yearKey = media === 'movie' ? 'primary_release_date' : 'first_air_date';
  if (p.get('with_origin_country')) list = list.filter((t) => p.get('with_origin_country').split('|').includes(t.country));
  if (p.get('with_original_language')) list = list.filter((t) => p.get('with_original_language').split('|').includes(t.lang));
  if (p.get('with_genres')) {
    const g = p.get('with_genres');
    const ids = g.split(/[|,]/).map(Number);
    list = list.filter((t) => (g.includes('|') ? ids.some((x) => t.genre_ids.includes(x)) : ids.every((x) => t.genre_ids.includes(x))));
  }
  if (p.get('with_keywords')) {
    const ids = p.get('with_keywords').split(/[|,]/).map(Number);
    const names = KEYWORDS.filter((k) => ids.includes(k.id)).map((k) => k.name);
    list = list.filter((t) => t.keywords.some((k) => names.includes(k)));
  }
  if (p.get(`${yearKey}.gte`)) list = list.filter((t) => t.year >= Number(p.get(`${yearKey}.gte`).slice(0, 4)));
  if (p.get(`${yearKey}.lte`)) list = list.filter((t) => t.year <= Number(p.get(`${yearKey}.lte`).slice(0, 4)));
  if (p.get('vote_count.lte')) list = list.filter((t) => t.votes <= Number(p.get('vote_count.lte')));
  if (p.get('with_watch_providers')) {
    const ids = p.get('with_watch_providers').split('|').map(Number);
    list = list.filter((t) => t.providers.some((x) => ids.includes(x)));
  }
  if (p.get('certification.lte')) {
    const max = FR_ORDER.indexOf(p.get('certification.lte'));
    list = list.filter((t) => t.cert && FR_ORDER.indexOf(t.cert) <= max);
  }
  if (p.get(`${yearKey}.gte`) && p.get(`${yearKey}.gte`) > new Date().toISOString().slice(0, 10)) {
    return media === 'movie' ? SOON.map((x) => ({ id: x.id, title: x.title, original_title: x.title, release_date: x.date, poster_path: '/mock/poster-soon.svg', backdrop_path: null, genre_ids: [878], original_language: 'en', vote_average: 0, vote_count: 0, popularity: 90, overview: 'Sortie prochaine.' })) : [];
  }
  if (p.get('without_genres')) {
    const ids = p.get('without_genres').split(',').map(Number);
    list = list.filter((t) => !t.genre_ids.some((g) => ids.includes(g)));
  }
  const sort = p.get('sort_by') || 'popularity.desc';
  list = [...list].sort((a, b) => (sort.startsWith('vote_average') ? b.vote - a.vote : b.votes - a.votes));
  return list.map(result);
}

function svg(name) {
  const m = /^(poster|backdrop|logo)-?(movie|tv)?-?(\d+)?/.exec(name) || [];
  const t = m[2] ? byKey.get(`${m[2]}:${m[3]}`) : null;
  const w = m[1] === 'backdrop' ? 1280 : m[1] === 'logo' ? 92 : 500;
  const h = m[1] === 'backdrop' ? 720 : m[1] === 'logo' ? 92 : 750;
  const color = t?.color || '#444';
  const label = (t?.title || name).replace(/[<&>"]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="#120e1a"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/>
<circle cx="${w * 0.7}" cy="${h * 0.3}" r="${Math.min(w, h) * 0.25}" fill="#ffffff" opacity="0.08"/>
<text x="${w * 0.08}" y="${h * 0.88}" fill="#f2eef8" font-family="sans-serif" font-size="${m[1] === 'backdrop' ? 64 : 44}" font-weight="700">${label}</text>
<text x="${w * 0.08}" y="${h * 0.94}" fill="#f2eef8" opacity="0.6" font-family="sans-serif" font-size="22">${t?.year || ''} · données d'exemple</text>
</svg>`;
}

export function startMockTmdb(port = 0) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.searchParams;
    const path = url.pathname;
    const json = (data, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (path.startsWith('/t/p/')) {
      const file = path.split('/').pop().replace(/\.svg$/, '');
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=3600' });
      return res.end(svg(file));
    }
    if (!p.get('api_key') && !String(req.headers.authorization || '').startsWith('Bearer ')) return json({ status_message: 'Invalid API key' }, 401);
    if (p.get('api_key') === 'bad') return json({ status_message: 'Invalid API key' }, 401);
    const page = Number(p.get('page') || 1);
    const paged = (list) => json({ page, total_pages: 1, results: page === 1 ? list : [] });
    let m;
    if (path === '/configuration') return json({ images: { base_url: 'x' } });
    if (path.startsWith('/trending/')) return paged([...titles].sort((a, b) => b.year - a.year).map(result));
    if ((m = /^\/(movie|tv)\/(popular|top_rated)$/.exec(path))) return paged(titles.filter((t) => t.media === m[1]).sort((a, b) => (m[2] === 'popular' ? b.votes - a.votes : b.vote - a.vote)).map(result));
    if ((m = /^\/discover\/(movie|tv)$/.exec(path))) return paged(discover(m[1], p));
    if ((m = /^\/watch\/providers\/(movie|tv)$/.exec(path))) return json({ results: PROVIDERS });
    if ((m = /^\/collection\/(\d+)$/.exec(path))) {
      if (m[1] !== '726871') return json({}, 404);
      return json({ id: 726871, name: 'Dune - Saga', parts: [byKey.get('movie:693134'), byKey.get('movie:438631')].map(result) });
    }
    if ((m = /^\/find\/(tt\d+)$/.exec(path))) {
      const t = titles.find((x) => `tt${String(x.id).padStart(7, '0')}` === m[1]);
      return json({ movie_results: t?.media === 'movie' ? [result(t)] : [], tv_results: t?.media === 'tv' ? [result(t)] : [] });
    }
    if (path === '/search/keyword') return json({ results: KEYWORDS.filter((k) => norm(k.name).includes(norm(p.get('query')))) });
    if (path === '/search/person') return json({ results: PEOPLE.filter((x) => norm(x.name).includes(norm(p.get('query')))).map((x) => ({ id: x.id, name: x.name, known_for_department: x.dept })) });
    if ((m = /^\/search\/(movie|tv|multi)$/.exec(path))) {
      const qy = norm(p.get('query'));
      const yearWanted = Number(p.get('primary_release_year') || p.get('first_air_date_year') || 0);
      const list = titles.filter((t) => (m[1] === 'multi' || t.media === m[1]) && (norm(t.title).includes(qy) || norm(t.original).includes(qy) || qy.includes(norm(t.title))) && (!yearWanted || t.year === yearWanted));
      const people = m[1] === 'multi' ? PEOPLE.filter((x) => norm(x.name).includes(qy)).map((x) => ({ id: x.id, name: x.name, media_type: 'person', known_for_department: x.dept })) : [];
      return json({ results: [...list.map(result), ...people] });
    }
    if ((m = /^\/(movie|tv)\/(\d+)\/recommendations$/.exec(path))) {
      const t = byKey.get(`${m[1]}:${m[2]}`);
      return t ? paged(detail(t).recommendations.results) : json({}, 404);
    }
    if ((m = /^\/(movie|tv)\/(\d+)$/.exec(path))) {
      const t = byKey.get(`${m[1]}:${m[2]}`);
      return t ? json(detail(t)) : json({ status_message: 'not found' }, 404);
    }
    if ((m = /^\/person\/(\d+)$/.exec(path))) {
      const x = PEOPLE.find((y) => y.id === Number(m[1]));
      if (!x) return json({}, 404);
      const cast = x.works.map((k) => byKey.get(k)).map((t) => ({ ...result(t), character: x.dept === 'Acting' ? 'Rôle' : undefined, job: x.dept === 'Directing' ? 'Director' : undefined }));
      return json({ id: x.id, name: x.name, biography: `${x.name} (biographie d'exemple).`, known_for_department: x.dept, profile_path: null, combined_credits: x.dept === 'Acting' ? { cast, crew: [] } : { cast: [], crew: cast } });
    }
    json({ status_message: 'not found' }, 404);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
