// Only source metadata is allowed into a release; no user DB is ever copied.
const keys = new Set(`applicationType phase startAt deadlineAt rawPeriod holdingText programIds aliases id source title subtitle performers days cadence scheduleText image url platformUrl updatedAt episodeCount description guests originalId parentId kind date time precision broadcastDate rawDate premium freePart linkLabel sourceOrder titleId sourceId episodeNumber episodeTitle programTitle links platforms platform endAt endDate eventDate rawTime note brand category provisionalId cast hosts episodePeople notes name credit characterId programOfficialUrl programPersonalities programPersonalityText programListenLinks year quarter status mediaType people studios staff synopsis schedule episodeMeta day_of_week dayOfWeek dayOfWeeks dayOfMonth raw date_precision time_known total aired role character officialUrl firstStart firstEnd nextBroadcast station personalities personalityText categoryId categoryLabel sourceUrl fetchedAt label listenLinks mentionedPeople number order performanceTitle performerText dateCandidates dateConflict dateProvenance dates catalogUrl episodeUrl section trackCount tracks brandIds character_name name_ja`.split(/\s+/));
const disabled = new Set(['downloaded','downloadable','favorite']);
keys.add('channelSlug'); keys.add('durationSeconds');
export function publicMetadata(value, key = '') {
  if (Array.isArray(value)) return value.map(x => publicMetadata(x, key));
  if (value && typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (disabled.has(k)) clean[k] = false;
      else if (k === 'downloadedCount') clean[k] = 0;
      else if (keys.has(k)) clean[k] = publicMetadata(v, k);
    }
    return clean;
  }
  if (typeof value === 'string') {
    if (/(?:^|[\s"'(])[A-Za-z]:[\\/]|file:\/\/|\\\\/.test(value)) return '';
    if (/^(?:https?:|javascript:|data:)/i.test(value) || /url$|^image$|^links$/i.test(key)) {
      try {
        const u = new URL(value);
        if (!['https:','http:'].includes(u.protocol) || u.username || u.password || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(u.hostname)) return '';
        if (/\.(?:m3u8|mpd|mp4|mp3|m4a|aac|zip)(?:$|[?#])/i.test(u.href)) return '';
        if ([...u.searchParams.keys()].some(k => /token|auth|signature|credential|cookie|secret|api.?key/i.test(k))) return '';
        return u.href;
      } catch { return ''; }
    }
  }
  return value;
}
