import { ApiError, http, Session } from '../assets/scripts/Session.js';
import type { Person } from '../../shared/protocol.js';

const session = new Session(http(''));
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const field = (id: string) => get<HTMLInputElement | HTMLTextAreaElement>(id);
const dialog = document.querySelector('dialog')!;
const notice = get('notice');
const pages = { home: '今天的我', say: '说一句', history: '翻一翻', profile: '人物档案', person: '身边的人' };
let editing: Person | undefined;
let before: string | null = null;
let busy = false;

function report(message: string) {
  (dialog.open ? dialog : document.body).append(notice);
  notice.querySelector('span')!.textContent = message;
  notice.hidden = false;
}

async function run(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  notice.hidden = true;
  const controls = document.querySelectorAll<HTMLButtonElement>('button');
  controls.forEach(button => button.disabled = true);
  try { await action(); }
  catch (error) {
    report(error instanceof ApiError ? error.message : '暂时无法读取，请重试。');
  } finally {
    busy = false;
    controls.forEach(button => button.disabled = false);
  }
}

function render() {
  const state = session.state;
  document.body.classList.toggle('starting', !state);
  get('intro').hidden = !!state;
  get('now').hidden = !state;
  if (!state) return;
  get('place').textContent = state.needs_advance ? '上次的片段' : state.place || '此刻';
  get('line').textContent = state.scene?.body ?? '暂时还没有新的片段。';
  if (state.needs_advance) report('这次没能更新，稍后再试。');
}

function refresh() {
  return run(async () => { await session.visit(); dialog.close(); render(); });
}

async function history(earlier = false) {
  const result = await session.timeline(earlier && before ? before : undefined);
  if (!earlier) get('entries').replaceChildren();
  for (const item of result.items) {
    const row = document.createElement('article');
    const header = document.createElement('small');
    const body = document.createElement('p');
    const date = new Date(item.happened_at).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    header.textContent = `${item.source === 'told' ? '亲述' : '想象'} · ${date}`;
    body.textContent = item.body;
    row.append(header, body);
    get('entries').append(row);
  }
  before = result.next_before;
  get('more').hidden = !before;
}

function show(page: keyof typeof pages, person?: Person) {
  notice.hidden = true;
  for (const id of Object.keys(pages)) get(id).hidden = id !== page;
  get('title').textContent = pages[page];
  get('back').hidden = page === 'home';
  dialog.scrollTop = 0;
  if (page === 'history') void run(() => history());
  if (page === 'profile') {
    field('about').value = session.state!.profile;
    get('people').replaceChildren();
    for (const entry of session.state!.people) {
      const button = document.createElement('button');
      button.textContent = entry.name;
      button.onclick = () => show('person', entry);
      get('people').append(button);
    }
  }
  if (page === 'person') {
    editing = person;
    field('name').value = person?.name ?? '';
    field('detail').value = person?.detail ?? '';
  }
}

get('menu').onclick = () => { show('home'); dialog.showModal(); };
get('close').onclick = () => dialog.close();
get('back').onclick = () => show(get('person').hidden ? 'home' : 'profile');
get('add').onclick = () => show('person');
get('more').onclick = () => run(() => history(true));
dialog.oncancel = event => { if (busy) event.preventDefault(); };
dialog.onclick = event => { if (!busy && event.target === dialog && event.clientX < dialog.getBoundingClientRect().left) dialog.close(); };
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-page]')) {
  button.onclick = () => show(button.dataset.page as keyof typeof pages);
}
for (const form of document.forms) form.onsubmit = event => {
  event.preventDefault();
  for (const input of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[required]')) {
    if (!input.value.trim()) { input.value = ''; input.reportValidity(); return; }
  }
  void run(async () => {
    if (form.id === 'intro') await session.start(field('self').value.trim(), field('usual').value.trim());
    if (form.id === 'say') {
      const value = field('today').value.trim();
      await session.tell({ text: field('note').value.trim(), place: value ? { scope: 'today', value } : undefined });
      form.reset();
    }
    if (form.id === 'edit') await session.tell({ text: field('about').value.trim(), update_profile: true });
    if (form.id === 'person') {
      const person = { person_no: editing?.person_no, name: field('name').value.trim(), detail: field('detail').value.trim() };
      await session.tell({ text: `${person.name}：${person.detail}`, person });
    }
    if (form.id === 'person') show('profile');
    else dialog.close();
    render();
  });
};
notice.querySelector('button')!.onclick = refresh;
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !dialog.open && session.state) void refresh();
});
void refresh();
