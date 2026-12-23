import { DAY_KEYS, idFor, safeUrl, cleanText, names, parseSourceDate, addDays } from './common.mjs';

export function radioRows(source, data) {
  if (!Array.isArray(data.entries)) throw new Error('일정 entries가 없습니다.');
  const programs = [], episodes = [], events = [];
  const updatedAt = data.dataset?.generatedAt || null;
  for (const e of data.entries) {
    if (e.id == null && !e.slug) continue;
    const id = idFor(source, 'program', e.id ?? e.slug);
    const title = cleanText(e.title, 400), performers = names(e.performers);
    const days = [...new Set(e.schedule?.daysOfWeek || [e.schedule?.dayOfWeek])].filter(x => DAY_KEYS.includes(x));
    const cadence = e.schedule?.cadence || 'unknown';
    const contents = Array.isArray(e.contents) ? e.contents : [];
    const platformUrl = source === 'onsen' && e.slug ? `https://www.onsen.ag/program/${encodeURIComponent(e.slug)}` : null;
    const summary = { id, source, title, performers, days, cadence, scheduleText: cleanText(e.schedule?.raw, 300), image: safeUrl(e.imageUrl), url: platformUrl || safeUrl(e.officialUrl), platformUrl, updatedAt, episodeCount: contents.length, downloadedCount: contents.filter(x => x.downloaded).length };
    const detail = { ...summary, channelSlug: cleanText(e.channelSlug, 200), people: (e.performers || []).map(p => typeof p === 'string' ? { name: cleanText(p, 100) } : { id: p.id ? String(p.id) : null, name: cleanText(p.name, 100) }), slug: e.slug, description: cleanText(e.description, 5000), guests: names(e.guests), originalId: String(e.id ?? e.slug) };
    programs.push({ id, source, title, search: `${title} ${performers.join(' ')} ${e.channelSlug === 'youtube-imas-official' ? '아이마스 아이돌마스터 imas idolmaster' : ''}`.toLowerCase(), days: days.join(','), cadence, summary, detail });
    const seen = new Set();
    for (const [sourceOrder, c] of contents.entries()) {
      const key = c.contentCode ?? c.id;
      if (key == null) continue; // No title-derived IDs for user records.
      const epId = idFor(source, 'episode', `${e.id ?? e.slug}|${key}|${c.isOmake ? 'bonus' : 'main'}`);
      if (seen.has(epId)) continue;
      seen.add(epId);
      const parsed = [c.startTime, c.uploadDate, c.displayDate, c.releasedAt, c.deliveryDateText].map(parseSourceDate).find(Boolean);
      // Only actual detail links are exposed; media/authenticated stream URLs stay in the source project.
      const directUrl = safeUrl(c.detailUrl) || (source === 'youtube' && /^[\w-]{11}$/.test(String(key)) ? `https://www.youtube.com/watch?v=${key}` : null);
      const ep = { id: epId, parentId: id, source, title: cleanText(c.title || c.deliveryDateText || '제목 없는 회차', 500), programTitle: title, contentKey: String(key), slug: e.slug, durationSeconds: Number.isFinite(Number(c.durationSeconds)) && Number(c.durationSeconds) > 0 ? Number(c.durationSeconds) : null, kind: c.isOmake ? 'bonus' : 'episode', date: parsed?.date || null, time: parsed?.time || null, precision: parsed?.precision || 'unknown', broadcastDate: parsed?.broadcastDate || null, rawDate: cleanText(c.displayDate || c.deliveryDateText || '', 200), premium: source==='audee' && c.videoDeliveryTargetId!=null ? Number(c.videoDeliveryTargetId)!==2 : !!c.premium, free:!!c.free, downloadedAsFreePart:!!c.downloadedAsFreePart, freePart: !!c.freePart, downloaded: !!c.downloaded, downloadable: !!c.downloadable, guests: names(c.guests), url: directUrl || summary.url, linkLabel: directUrl ? '회차 원문' : '프로그램 원문', updatedAt };
      episodes.push({ id: epId, source, programId: id, date: ep.date, title: ep.title, summary: ep });
      ep.sourceOrder = sourceOrder;
    }
    const knownDates = episodes.filter(x => x.programId === id && x.date).map(x => x.date).sort();
    // Yearless episode labels remain undated. A recently collected weekly
    // schedule can still be shown as a schedule, never as a confirmed episode.
    const collectedDate = parseSourceDate(updatedAt)?.date;
    const scheduleAnchor = knownDates.at(-1) || collectedDate;
    if (cadence === 'weekly' && scheduleAnchor) for (const weekday of days) {
      const tm = summary.scheduleText.match(/(\d{1,2})(?:時|:)(\d{2})?/);
      const rawTime = tm && Number(tm[1]) <= 28 ? `${tm[1].padStart(2, '0')}:${tm[2] || '00'}` : null;
      events.push({ id: `${id}:${weekday}`, source, parentId: id, kind: 'broadcast', weekday, recurrence: 'weekly', startDate: knownDates[0] || collectedDate, endLimit: addDays(scheduleAnchor, 14), summary: { id: `${id}:${weekday}`, parentId: id, source, kind: 'broadcast', title, url: summary.url, image: summary.image, rawTime, precision: 'approximate', scheduleText: summary.scheduleText, updatedAt, note: knownDates.length ? '주간 편성 참고 · 마지막 날짜 확인 회차 이후 14일까지만 표시 · 공개 여부 별도 확인' : '최근 수집된 정규 편성 · 실제 회차 공개·휴방 미확인' } });
    }
    // These sources infer the board weekday from their last upload. Keep it as
    // an explicitly labelled hint, never a newly published episode or weekly promise.
    if (source !== 'onsen' && cadence !== 'weekly' && collectedDate) for (const weekday of days) {
      const hintId = `${id}:hint:${weekday}`;
      events.push({ id: hintId, source, parentId: id, kind: 'scheduleHint', weekday, recurrence: 'weekly', startDate: collectedDate, endLimit: addDays(collectedDate, 14), summary: { id: hintId, parentId: id, source, kind: 'scheduleHint', title, url: summary.url, image: summary.image, precision: 'approximate', updatedAt, scheduleText: summary.scheduleText, note: `요일 참고 · 기존 업로드 요일 기준, 오늘 공개 여부 미확인${knownDates.length ? ` · 마지막 날짜 확인 회차 ${knownDates.at(-1)}` : ''}` } });
    }
  }
  return { programs, episodes, events, updatedAt, count: programs.length };
}

export function animeRows(data, compiled = {}) {
  if (!Array.isArray(data.entries)) throw new Error('작품 entries가 없습니다.');
  const events = [], works = [], updatedAt = data.dataset?.last_link_refresh_at || null;
  const indexedCredits = new Map();
  for (const p of compiled.indexes?.people || []) for (const role of p.roles || []) {
    if (!role.entry_id) continue;
    if (!indexedCredits.has(role.entry_id)) indexedCredits.set(role.entry_id, { people: [], staff: [] });
    const cast = role.kind === 'voice_actor';
    indexedCredits.get(role.entry_id)[cast ? 'people' : 'staff'].push({ id: String(p.id), name: cleanText(p.name_ja || p.name, 100), aliases: [p.name_ja, p.name].filter(Boolean), ...(cast ? { character: cleanText(role.character_name_ja || role.character_name, 100) } : { role: cleanText(role.role, 100) }) });
  }
  const mergeCredits = items => [...new Map(items.map(p => [`${p.id}|${p.character || p.role || ''}`, p])).values()];
  for (const e of data.entries) {
    if (!e.id) continue;
    const workId = idFor('anime', 'work', e.id), title = cleanText(e.titles?.ja || e.titles?.en, 400);
    const people = mergeCredits([...(e.extensions?.credits?.characters || []).map(c => ({ id: String(c.voice_actor_mal_id || ''), name: cleanText(c.voice_actor_name_ja || c.voice_actor_name, 100), character: cleanText(c.character_name_ja || c.character_name, 100), aliases: [...new Set([c.voice_actor_name_ja, c.voice_actor_name].filter(Boolean).map(x => cleanText(x, 100)))] })), ...(indexedCredits.get(e.id)?.people || [])]);
    const staff = mergeCredits([...(e.extensions?.credits?.staff || []).map(p => ({ id: String(p.person_mal_id || ''), name: cleanText(p.name_ja || p.name, 100), aliases: [p.name_ja, p.name].filter(Boolean), role: cleanText(p.role, 100) })), ...(indexedCredits.get(e.id)?.staff || [])]);
    const summary = { id: workId, source: 'anime', title, subtitle: cleanText(e.titles?.en, 400), year: e.season?.year || null, quarter: e.season?.quarter || '', status: e.status, mediaType: e.extensions?.media_type || '', scheduleText: [e.schedule?.day_of_week, e.schedule?.time].filter(Boolean).join(' '), url: safeUrl(e.source_links?.official) || safeUrl(e.source_links?.mal), image: safeUrl(e.extensions?.image_url || e.extensions?.image?.large || e.image_url), updatedAt };
    works.push({ id: workId, source: 'anime', title, search: `${title} ${summary.subtitle} ${[...people, ...staff].flatMap(p => [p.name, ...(p.aliases || [])]).join(' ')} ${(e.extensions?.studios || []).join(' ')}`.toLowerCase(), year: summary.year, quarter: summary.quarter, status: summary.status, mediaType: summary.mediaType, summary, detail: { ...summary, people, studios: e.extensions?.studios || [], staff, synopsis: cleanText(e.extensions?.synopsis, 6000), originalId: e.id, schedule: e.schedule, episodeMeta: e.extensions?.episode_meta } });
    if (e.status === 'finished_airing') continue;
    const s = e.schedule || {}, meta = e.extensions?.schedule_meta || {};
    const start = parseSourceDate(s.date);
    const base = { id: idFor('anime', 'work', e.id), source: 'anime', kind: 'anime', title: cleanText(e.titles?.ja || e.titles?.en, 400), url: safeUrl(e.source_links?.official) || safeUrl(e.source_links?.mal), rawTime: meta.time_known === false ? null : s.time, updatedAt, note: '주간 편성 기준 · 휴방·화수 미확정', precision: 'approximate' };
    if (e.status === 'currently_airing' && e.schedule_kind === 'weekly_broadcast' && DAY_KEYS.includes(s.day_of_week)) {
      events.push({ id: base.id, source: 'anime', kind: 'anime', weekday: s.day_of_week, recurrence: 'weekly', startDate: start?.date || null, summary: base });
    } else if (start && meta.date_precision !== 'month' && meta.date_precision !== 'year' && meta.schedule_confidence !== 'seasonal') {
      const parsed = parseSourceDate(`${start.date} ${base.rawTime || ''}`);
      events.push({ id: base.id, source: 'anime', kind: 'anime', date: parsed?.date || start.date, summary: { ...base, date: parsed?.date || start.date, time: parsed?.time, precision: parsed?.precision || 'date', note: '첫 방영·공개 예정' } });
    }
  }
  return { programs: [], episodes: [], events, works, updatedAt, count: data.entries.length };
}

export function imasRows(schedule, tickets, birthdays, changes) {
  if (!Array.isArray(schedule) || !Array.isArray(tickets) || !birthdays || typeof birthdays !== 'object' || Array.isArray(birthdays)) throw new Error('아이마스 데이터 형식이 다릅니다.');
  const events = [], updatedAt = changes?.generated_at || null;
  // Existing schedule rows do not have stable IDs. These source locators are for display only.
  for (const e of schedule) {
    const parsed = parseSourceDate(e.date);
    if (!parsed) continue;
    const dates = String(e.date).match(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/g) || [];
    let end = dates.length > 1 ? parseSourceDate(dates.at(-1))?.date : null;
    // A written month/day range is anchored to its explicit full start date.
    const range = String(e.date).match(/(?:Ongoing\s+)?(\d{1,2})\/(\d{1,2})\s*[~～]\s*(\d{1,2})\/(\d{1,2})/i);
    if (!end && range && Number(parsed.date.slice(5, 7)) === Number(range[1]) && Number(parsed.date.slice(8)) === Number(range[2])) {
      const md = `${range[3].padStart(2, '0')}-${range[4].padStart(2, '0')}`;
      const year = Number(parsed.date.slice(0, 4)) + Number(md < parsed.date.slice(5));
      end = parseSourceDate(`${year}-${md}`)?.date || null;
    }
    const id = idFor('imas', 'schedule', `${e.link}|${e.title}|${e.date}|${e.brand}`);
    const category = cleanText(e.category, 150), kind = /ライブ・イベント/.test(category) ? 'event' : /ラジオ|配信番組/.test(category) ? 'scheduled' : /コラボ・キャンペーン/.test(category) ? 'campaign' : /グッズ/.test(category) ? 'release' : 'event';
    events.push({ id, source: 'imas', kind, date: parsed.date, endDate: end && end >= parsed.date ? end : null, summary: { id, source: 'imas', kind, category, title: cleanText(e.title, 500), brand: cleanText(e.brand, 100), date: parsed.date, time: parsed.time, precision: parsed.precision, rawDate: cleanText(e.date, 200), url: safeUrl(e.link), updatedAt, provisionalId: true } });
  }
  for (const group of tickets) for (const a of group.applications || []) {
    const parsed = parseSourceDate(a.deadline);
    if (!parsed) continue;
    const id = idFor('imas', 'deadline', `${group.live_name}|${a.phase_title}|${a.deadline}`);
    events.push({ id, source: 'imas', kind: 'deadline', date: parsed.date, summary: { id, source: 'imas', kind: 'deadline', applicationType: 'ticket', phase: cleanText(a.phase_title, 250), startAt: a.start_at || null, rawPeriod: cleanText(a.display_period, 700), title: cleanText([group.live_name, a.phase_title].filter(Boolean).join(' · '), 500), brand: cleanText(a.brand || group.brand, 100), date: parsed.date, time: parsed.time, precision: parsed.precision, url: safeUrl(a.description), updatedAt, provisionalId: true } });
  }
  for (const [day, people] of Object.entries(birthdays)) {
    if (!/^\d{1,2}\/\d{1,2}$/.test(day) || !Array.isArray(people)) continue;
    const monthDay = day.split('/').map(x => x.padStart(2, '0')).join('-');
    for (const p of people) {
      const id = idFor('imas', 'birthday', `${p.name}|${p.brand}|${monthDay}`);
      events.push({ id, source: 'imas', kind: 'birthday', date: monthDay, recurrence: 'yearly', summary: { id, source: 'imas', kind: 'birthday', title: `${cleanText(p.name, 100)} 생일`, brand: cleanText(p.brand, 100), precision: 'date', updatedAt, provisionalId: true } });
    }
  }
  return { programs: [], episodes: [], events, updatedAt, count: events.length };
}
