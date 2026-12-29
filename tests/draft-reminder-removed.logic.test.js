const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.resolve(__dirname,'..',name),'utf8');

test('期限が近い案件の赤いお知らせは、どの画面にも出さない（会長 2026-12-29）',()=>{
  const html=read('index.html');
  assert.doesNotMatch(html,/rDraftReminder|draft-remind-banner/);
  assert.doesNotMatch(read('owner-yellow-ui.css'),/draft-remind-banner/);
  assert.match(html,/innerHTML=rolePreviewBanner\(\)\+rHpFeeReminder\(\)\+html;/,'ほかのお知らせと画面の中身はそのまま');
  assert.match(html,/function getDraftJobsToday\(/,'期限の計算はほかの機能が使うので残す');
});
