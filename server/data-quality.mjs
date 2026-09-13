export function validateCollection(rows,previousCount) {
  const count=rows.fetchedCount??rows.count;
  if(!Number.isInteger(count)||count<1)throw Error('수집 결과가 비어 있어 기존 자료를 유지합니다.');
  if(previousCount>=20&&count<previousCount*0.7)throw Error(`수집 항목이 ${previousCount}개에서 ${count}개로 크게 줄어 반영을 보류했습니다.`);
}
export function dataQuality(db,date) {
  const missingDates=db.prepare('SELECT source,count(*) AS count FROM episodes WHERE date IS NULL GROUP BY source').all();
  const futureSaved=db.prepare("SELECT id,source,title,date FROM episodes WHERE date>? AND json_extract(summary,'$.downloaded')=1 ORDER BY date LIMIT 30").all(date);
  return {missingDates,futureSaved,note:'날짜 미상은 오류로 단정하지 않습니다. 연도를 추측해 넣지 않으며 미래로 표시된 보관 회차는 원문과 비교해 주세요.'};
}
