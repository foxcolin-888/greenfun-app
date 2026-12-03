// 全局错误兜底：脚本异常 / 未处理 Promise 拒绝时给出提示而非静默空白
function _showGlobalErr(msg) {
  var t = document.getElementById('toast');
  if (t) { t.textContent = msg; t.classList.remove('hidden'); }
}
window.addEventListener('error', function () { _showGlobalErr('页面脚本异常，请刷新重试'); });
window.addEventListener('unhandledrejection', function (e) {
  console.error(e.reason);
  _showGlobalErr('操作失败：' + (e.reason && e.reason.message ? e.reason.message : String(e.reason)));
});
// 绿趣 · 家装阳台植物花园全流程管理 —— 前端逻辑（原生 JS，无第三方依赖）
const API = '/api';
const ROLE_NAMES = { admin: '管理员', manager: '店长', sales: '销售顾问', designer: '设计师' };
const state = {
  view: 'customers',
  token: localStorage.getItem('gf_token') || '',
  user: null,               // {username,name,role}
  customers: [],
  stages: [],
  current: null,
  activeStage: 1,
  filters: { q: '', stage: '', owner: '', status: '' },
  operator: '',
  activeFormFile: null,
  // 报价台
  quote: { customerId: '', items: [], params: {}, editing: null },
  // 方案设计
  scheme: null,
  settings: null,
  categories: [],
  prices: [],
  creditBalance: 0,
};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// 方案设计 · AI 生图模型预设
// credit 为单张消耗积分（0=免费）；最终扣费 = credit × 张数，可被系统设置覆盖
const IMG_MODELS = [
  { id: 'pollinations-flux', name: 'Pollinations Flux（免费免 Key）', provider: 'pollinations', model: 'flux', base_url: '', credit: 0, quality: 'standard', desc: '免费免 Key，速度中等，适合快速出图' },
  { id: 'pollinations-turbo', name: 'Pollinations Turbo（免费免 Key）', provider: 'pollinations', model: 'turbo', base_url: '', credit: 0, quality: 'standard', desc: '免费快速版，适合草图预览' },
  { id: 'pollinations-realism', name: 'Pollinations 写实（免费免 Key）', provider: 'pollinations', model: 'flux-realism', base_url: '', credit: 0, quality: 'standard', desc: '免费写实风格增强' },
  { id: 'doubao-seedream', name: '豆包 Seedream（火山方舟 · 国内可达）', provider: 'openai', model: 'doubao-seedream-5-0-260128', base_url: 'https://ark.cn-beijing.volces.com/api/v3', credit: null, quality: 'standard', desc: '字节跳动国内服务，服务器直连可达；需在系统设置填写火山方舟 API Key' },
  { id: 'custom', name: '自定义（使用系统设置）', provider: '', model: '', base_url: '', credit: null, quality: 'standard', desc: '读取系统设置→生图模型 API 接口中的配置（如 Gemini）' },
];
const ASPECT_RATIOS = [
  { id: 'auto', label: '自动', size: '' },
  { id: '1:1', label: '1:1', size: '1024x1024' },
  { id: '16:9', label: '16:9', size: '1024x576' },
  { id: '9:16', label: '9:16', size: '576x1024' },
  { id: '4:3', label: '4:3', size: '1024x768' },
  { id: '3:4', label: '3:4', size: '768x1024' },
  { id: '3:2', label: '3:2', size: '1024x683' },
  { id: '2:3', label: '2:3', size: '683x1024' },
];
const QUALITY_SIZES = {
  // Seedream 5.0 标准：短边 ≥ 1920、长边 ≤ 4096、总像素 ≥ 3686400
  // 各比例按短边 {标清1920 / 高清2048 / 2K2560 / 4K4096} 等比换算，长边超出 4096 时截断
  '1:1': { sd: '1920x1920', hd: '2048x2048', '2k': '2560x2560', '4k': '4096x4096' },
  '16:9': { sd: '3413x1920', hd: '3640x2048', '2k': '4096x2304', '4k': '4096x2304' },
  '9:16': { sd: '1920x3413', hd: '2048x3640', '2k': '2304x4096', '4k': '2304x4096' },
  '4:3': { sd: '2560x1920', hd: '2731x2048', '2k': '3413x2560', '4k': '4096x3072' },
  '3:4': { sd: '1920x2560', hd: '2048x2731', '2k': '2560x3413', '4k': '3072x4096' },
  '3:2': { sd: '2880x1920', hd: '3072x2048', '2k': '3840x2560', '4k': '4096x2731' },
  '2:3': { sd: '1920x2880', hd: '2048x3072', '2k': '2560x3840', '4k': '2731x4096' },
};
const QUALITY_LABELS = { sd: '标清', hd: '高清', '2k': '2K', '4k': '4K', custom: '自定义 (不限制)' };

function esc(s) {
  return (s == null ? '' : String(s))
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
// 账号是否拥有某权限：管理员恒有；否则看登录时返回的 permissions（已按角色默认回落）
function can(perm) {
  const u = state.user;
  if (!u) return false;
  if (u.role === 'admin') return true;
  const ps = u.permissions || [];
  return ps.includes(perm);
}
const stageName = id => (state.stages.find(s => s.id === +id) || {}).name || ('阶段' + id);
const STATUS_CLASS = { '线索': 'st-lead', '已成交': 'st-deal', '无效': 'st-loss' };
const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
function fmt(n) { return (Math.round((n || 0) * 100) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmt0(n) { return (n || 0).toLocaleString('zh-CN'); }

// 根据模型预设 + 画面比例 + 画质 计算最终 size 字符串
// customW/customH 仅当 qualityId==='custom' 时生效，可填任意像素（后端不截断 → 不限制）
// 部分模型有最小尺寸限制（如豆包 Seedream 5.0 要求短边≥1920），低于下限时按比例放大
function computeGenSize(modelId, aspectId, qualityId, fallbackSize, customW, customH) {
  let w, h;
  if (qualityId === 'custom') {
    w = (customW && +customW > 0) ? Math.round(+customW) : 4096;
    h = (customH && +customH > 0) ? Math.round(+customH) : 4096;
  } else if (aspectId === 'auto') {
    [w, h] = (fallbackSize || '1024x1024').split('x').map(Number);
  } else {
    const map = QUALITY_SIZES[aspectId];
    const s = (map && map[qualityId]) || (map && map.sd) || fallbackSize || '1024x1024';
    [w, h] = s.split('x').map(Number);
  }
  const isSeedream = /seedream/i.test(modelId || '');
  const minShort = isSeedream ? 1920 : 0;
  if (minShort > 0) {
    const shortSide = Math.min(w, h);
    if (shortSide > 0 && shortSide < minShort) {
      const scale = minShort / shortSide;
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
  }
  return w + 'x' + h;
}
// 根据设置值反推当前选中的预设
function findImgModelPreset(cfg) {
  if (!cfg) return IMG_MODELS[0];
  if (cfg.provider === 'pollinations') return IMG_MODELS.find(m => m.id === 'pollinations-flux') || IMG_MODELS[0];
  const m = IMG_MODELS.find(x => x.provider === cfg.provider && x.model === cfg.model && x.id !== 'custom');
  return m || IMG_MODELS[IMG_MODELS.length - 1]; // custom
}
// 根据方案字段自动拼出生图提示词（绿植软装专业口吻）
function buildSchemePrompt(s) {
  s = s || {};
  const room = (s.room_type || '阳台').trim() || '阳台';
  const req = (s.requirements || '').trim();
  let p = `室内绿植软装设计效果图，${room}空间。`;
  if (req) p += `客户需求：${req}。`;
  p += '整体风格自然清新、层次丰富，以琴叶榕、龟背竹、垂吊绿植等真实植物为主景，搭配木质或陶土花器，柔和自然采光，真实摄影质感，8K 高清，构图完整、留白合理。';
  return p;
}
function parseQualityFromSize(aspectId, size) {
  if (aspectId === 'auto') return 'sd';
  const map = QUALITY_SIZES[aspectId] || {};
  for (const k of ['sd', 'hd', '2k', '4k']) { if (map[k] === size) return k; }
  return 'sd';
}

async function api(method, path, body) {
  const opt = { method, headers: { 'Content-Type': 'application/json' } };
  if (state.token) opt.headers['Authorization'] = 'Bearer ' + state.token;
  if (body) opt.body = JSON.stringify(body);
  const r = await fetch(API + path, opt);
  if (r.status === 401) { forceLogin(); throw new Error('未登录'); }
  if (!r.ok && r.status !== 404 && r.status !== 403) throw new Error('请求失败 ' + r.status);
  try { return await r.json(); } catch { return {}; }
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 1800);
}

// ---------------- 登录 ----------------
function forceLogin() {
  state.token = ''; state.user = null; localStorage.removeItem('gf_token');
  $('#loginGate').classList.remove('hidden');
  $('#topbar').classList.add('hidden');
  $('#app').classList.add('hidden');
}
async function doLogin() {
  const username = $('#loginUser').value.trim();
  const password = $('#loginPw').value;
  if (!username || !password) { $('#loginErr').textContent = '请输入账号和密码'; return; }
  try {
    const r = await fetch(API + '/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const d = await r.json();
    if (!r.ok) { $('#loginErr').textContent = d.error || '登录失败'; return; }
    state.token = d.token; state.user = d.user; state.operator = d.user.name;
    localStorage.setItem('gf_token', d.token);
    await enterApp();
  } catch (e) { $('#loginErr').textContent = '网络错误，请重试'; }
}
async function enterApp() {
  $('#loginGate').classList.add('hidden');
  $('#topbar').classList.remove('hidden');
  $('#app').classList.remove('hidden');
  $('#ubName').textContent = state.user.name;
  $('#ubRole').textContent = ROLE_NAMES[state.user.role] || state.user.role;
  // 角色导航
  $$('#nav .nav-btn').forEach(b => {
    const need = b.dataset.role;
    const perm = b.dataset.perm;
    let hide = !!(need && !need.split(',').includes(state.user.role));
    if (perm && !can(perm)) hide = true;   // 细粒度授权（如「价格库」）
    b.style.display = hide ? 'none' : '';
  });
  state.stages = await api('GET', '/stages');
  await loadCreditBalance();
  await switchView('customers');
}
async function loadCreditBalance() {
  try {
    const d = await api('GET', '/me/credits');
    state.creditBalance = d.balance || 0;
    const el = $('#ubCredit');
    if (el) el.textContent = '💎 ' + fmt0(state.creditBalance);
  } catch (e) { /* 忽略 */ }
}

// ---------------- 初始化 ----------------
async function init() {
  $('#loginBtn').addEventListener('click', doLogin);
  $('#loginPw').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
  $('#logoutBtn').addEventListener('click', async () => { try { await api('POST', '/logout'); } catch {} forceLogin(); });
  $('#ubCredit').addEventListener('click', loadCreditBalance);
  $$('#nav .nav-btn').forEach(b => b.addEventListener('click', () => switchView(b.dataset.view)));
  $('#drawerMask').addEventListener('click', closeDrawer);
  if (state.token) {
    try {
      const me = await api('GET', '/me');
      if (me.user) { state.user = me.user; state.operator = me.user.name; return enterApp(); }
    } catch {}
  }
  forceLogin();
}
async function switchView(v) {
  state.view = v;
  $$('#nav .nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  if (v === 'customers') return renderCustomers();
  if (v === 'kanban') return renderKanban();
  if (v === 'quote') return renderQuote();
  if (v === 'scheme') return renderScheme();
  if (v === 'cases') return renderCases();
  if (v === 'site') return renderSite();
  if (v === 'contacts') return renderContacts();
  if (v === 'forms') return renderForms();
  if (v === 'stats') return renderStats();
  if (v === 'prices') return renderPrices();
  if (v === 'credits') return renderCredits();
  if (v === 'settings') return renderSettings();
  if (v === 'users') return renderUsers();
  if (v === 'sales') return renderSales();
}

// ---------------- 客户档案 ----------------
async function renderCustomers() {
  state.customers = await api('GET', '/customers');
  const f = state.filters;
  const list = state.customers.filter(c => {
    if (f.q && !(`${c.name}${c.phone}${c.wechat}${c.owner}`.includes(f.q))) return false;
    if (f.stage && String(c.current_stage) !== f.stage) return false;
    if (f.owner && (c.owner || '') !== f.owner) return false;
    if (f.status && (c.status || '') !== f.status) return false;
    return true;
  });
  const app = $('#app');
  app.innerHTML = `
    <div class="toolbar">
      <input class="search" id="fQ" placeholder="搜索 姓名/电话/微信/负责人" value="${esc(f.q)}">
      <select id="fStage"><option value="">全部阶段</option>${state.stages.map(s => `<option value="${s.id}" ${f.stage==s.id?'selected':''}>${s.name}</option>`).join('')}</select>
      <select id="fStatus"><option value="">全部状态</option>${['线索','跟进中','已转化','已成交','无效'].map(s=>`<option ${f.status==s?'selected':''}>${s}</option>`).join('')}</select>
      <select id="fOwner"><option value="">全部负责人</option>${[...new Set(state.customers.map(c=>c.owner).filter(Boolean))].map(o=>`<option ${f.owner==o?'selected':''}>${esc(o)}</option>`).join('')}</select>
      <div class="spacer"></div>
      <button class="btn" id="btnNew">+ 新增客户</button>
    </div>
    ${list.length ? `
    <table class="cust-table">
      <thead><tr><th>客户</th><th>电话</th><th>来源渠道</th><th>预算</th><th>当前阶段</th><th>负责人</th><th>状态</th><th></th></tr></thead>
      <tbody>
        ${list.map(c => `
          <tr data-id="${c.id}">
            <td><b>${esc(c.name||'未命名')}</b></td>
            <td>${esc(c.phone||'')}</td>
            <td>${esc(c.source_channel||'')}</td>
            <td>${esc(c.budget_range||'—')}</td>
            <td><span class="stage-pill">${esc(stageName(c.current_stage))}</span></td>
            <td>${esc(c.owner||'—')}</td>
            <td><span class="status-pill ${STATUS_CLASS[c.status]||'st-lead'}">${esc(c.status||'线索')}</span></td>
            <td><button class="btn sm ghost" data-open="${c.id}">打开</button></td>
          </tr>`).join('')}
      </tbody>
    </table>` : `<div class="empty">还没有客户，点右上角「+ 新增客户」开始登记</div>`}
  `;
  $('#fQ').addEventListener('input', e => { f.q = e.target.value; renderCustomers(); });
  $('#fStage').addEventListener('change', e => { f.stage = e.target.value; renderCustomers(); });
  $('#fStatus').addEventListener('change', e => { f.status = e.target.value; renderCustomers(); });
  $('#fOwner').addEventListener('change', e => { f.owner = e.target.value; renderCustomers(); });
  $('#btnNew').addEventListener('click', openNew);
  $$('[data-id]').forEach(tr => tr.addEventListener('click', () => openCustomer(+tr.dataset.id)));
  $$('[data-open]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); openCustomer(+b.dataset.open); }));
}

// ---------------- 新增 / 详情抽屉 ----------------
function openDrawer() { $('#drawer').classList.remove('hidden'); }
function closeDrawer() { $('#drawer').classList.add('hidden'); $('#drawerPanel').innerHTML = ''; state.current = null; }

function openNew() {
  openDrawer();
  $('#drawerPanel').innerHTML = `
    <div class="dp-head"><h2>新增客户</h2><button class="close" id="dClose">×</button></div>
    <div class="dp-body">
      <div class="section">
        <h3>第一步 · 建立客户档案</h3>
        <div class="grid">
          <div class="field"><label>客户姓名 *</label><input id="nName" placeholder="必填"></div>
          <div class="field"><label>联系电话</label><input id="nPhone"></div>
          <div class="field"><label>微信</label><input id="nWechat"></div>
          <div class="field"><label>来源渠道</label><select id="nSource">${['','小红书','抖音','美团','微信','门店','社区活动','异业合作','B端沙龙','老客户转介绍'].map(o=>`<option>${o}</option>`).join('')}</select></div>
          <div class="field"><label>负责人</label><input id="nOwner" value="${esc(state.operator)}" placeholder="跟进人"></div>
          <div class="field"><label>状态</label><select id="nStatus">${['线索','跟进中','已转化','已成交','无效'].map(o=>`<option ${o==='线索'?'selected':''}>${o}</option>`).join('')}</select></div>
          <div class="field full"><label>地址</label><input id="nAddr"></div>
        </div>
        <div style="margin-top:14px"><button class="btn" id="nCreate">创建并填写流程</button></div>
      </div>
    </div>`;
  $('#dClose').addEventListener('click', closeDrawer);
  $('#nCreate').addEventListener('click', async () => {
    const name = $('#nName').value.trim();
    if (!name) return toast('请填写客户姓名');
    const c = await api('POST', '/customers', {
      name, phone: $('#nPhone').value, wechat: $('#nWechat').value,
      source_channel: $('#nSource').value, owner: $('#nOwner').value,
      status: $('#nStatus').value, address: $('#nAddr').value, operator: state.operator,
    });
    toast('已创建'); openCustomer(c.id);
  });
}

async function openCustomer(id) {
  const d = await api('GET', `/customers/${id}`);
  if (d.error) return toast('客户不存在或无权限');
  state.current = d; state.activeStage = d.customer.current_stage || 1;
  openDrawer(); renderDetail();
}

function renderDetail() {
  const { customer: c, stages, log } = state.current;
  const quotes = state.current.quotes || [];
  const panel = $('#drawerPanel');
  panel.innerHTML = `
    <div class="dp-head">
      <h2>${esc(c.name)} <span class="stage-pill">${esc(stageName(c.current_stage))}</span></h2>
      <button class="close" id="dClose">×</button>
    </div>
    <div class="dp-body">
      <div class="section">
        <h3>客户档案</h3>
        <div class="grid">
          <div class="field"><label>姓名</label><input data-p="name" value="${esc(c.name)}"></div>
          <div class="field"><label>电话</label><input data-p="phone" value="${esc(c.phone)}"></div>
          <div class="field"><label>微信</label><input data-p="wechat" value="${esc(c.wechat)}"></div>
          <div class="field"><label>来源渠道</label><select data-p="source_channel">${['','小红书','抖音','美团','微信','门店','社区活动','异业合作','B端沙龙','老客户转介绍'].map(o=>`<option ${c.source_channel===o?'selected':''}>${o}</option>`).join('')}</select></div>
          <div class="field"><label>住宅类型</label><select data-p="residence_type">${['','公寓','别墅','排屋','平层','LOFT','其他'].map(o=>`<option ${c.residence_type===o?'selected':''}>${o}</option>`).join('')}</select></div>
          <div class="field"><label>阳台面积(㎡)</label><input data-p="balcony_area" value="${esc(c.balcony_area)}"></div>
          <div class="field"><label>预算</label><select data-p="budget_range">${['','1万以下','1-3万','3-5万','5-10万','10万以上'].map(o=>`<option ${c.budget_range===o?'selected':''}>${o}</option>`).join('')}</select></div>
          <div class="field"><label>负责人</label><input data-p="owner" value="${esc(c.owner)}"></div>
          <div class="field"><label>状态</label><select data-p="status">${['线索','跟进中','已转化','已成交','无效'].map(o=>`<option ${c.status===o?'selected':''}>${o}</option>`).join('')}</select></div>
          <div class="field"><label>当前阶段</label><select id="pStage">${state.stages.map(s=>`<option value="${s.id}" ${c.current_stage===s.id?'selected':''}>${s.name}</option>`).join('')}</select></div>
          <div class="field full"><label>地址</label><input data-p="address" value="${esc(c.address)}"></div>
          <div class="field full"><label>备注</label><textarea data-p="notes">${esc(c.notes)}</textarea></div>
        </div>
        <div style="display:flex;gap:10px;margin-top:12px">
          <button class="btn" id="saveProfile">保存档案</button>
          <button class="btn amber" id="gotoQuote">去报价台 →</button>
          <button class="btn ghost" id="delCust">删除客户</button>
        </div>
      </div>

      ${quotes.length ? `<div class="section"><h3>报价单</h3>
        <table class="mini-table"><thead><tr><th>单号</th><th>合计</th><th>状态</th><th></th></tr></thead><tbody>
        ${quotes.map(q=>`<tr><td>${esc(q.quote_no)}</td><td>¥${fmt(q.total)}</td><td><span class="status-pill ${q.status==='已批'?'st-deal':'st-lead'}">${esc(q.status)}</span></td>
          <td><button class="btn sm ghost" data-printq="${q.id}">打印</button> <button class="btn sm ghost" data-matprep="${q.id}">📦 物料</button></td></tr>`).join('')}
        </tbody></table></div>` : ''}

      <div class="section">
        <h3>全流程八阶段登记（V5）</h3>
        <div class="stage-tabs" id="stageTabs">
          ${state.stages.map(s => `<span class="stage-tab ${stages[s.id]?'done':''} ${s.id===state.activeStage?'active':''}" data-st="${s.id}"><span class="dot"></span>${s.id}. ${esc(s.name)}</span>`).join('')}
        </div>
        <div id="stageBody"></div>
      </div>

      <div class="section">
        <h3>操作日志</h3>
        ${log.length ? `<div style="font-size:12px;color:var(--muted)">` + log.map(l=>`<div>· ${esc(l.created_at)} ${esc(l.operator||'')} — ${esc(l.detail||l.action)}</div>`).join('') + `</div>` : '<div class="empty">暂无</div>'}
      </div>
    </div>`;
  $('#dClose').addEventListener('click', closeDrawer);
  $('#saveProfile').addEventListener('click', saveProfile);
  $('#gotoQuote').addEventListener('click', () => { const id = c.id; closeDrawer(); switchView('quote').then(() => { state.quote.customerId = String(id); const sel = $('#qCustomer'); if (sel) { sel.value = String(id); onQuoteCustomerChange(); } }); });
  $$('[data-printq]').forEach(b => b.addEventListener('click', () => printQuote(+b.dataset.printq)));
  $$('[data-matprep]').forEach(b => b.addEventListener('click', () => openMaterialPrep(+b.dataset.matprep)));
  $('#delCust').addEventListener('click', async () => {
    if (!confirm('确认删除该客户及其所有阶段数据？')) return;
    const r = await api('DELETE', `/customers/${c.id}`);
    if (r.error) return toast(r.error);
    toast('已删除'); closeDrawer(); renderCustomers();
  });
  $$('#stageTabs .stage-tab').forEach(t => t.addEventListener('click', () => { state.activeStage = +t.dataset.st; renderStageBody(); $$('#stageTabs .stage-tab').forEach(x=>x.classList.toggle('active',+x.dataset.st===state.activeStage)); }));
  renderStageBody();
}

function renderStageBody() {
  const st = state.stages.find(s => s.id === state.activeStage);
  const data = (state.current.stages[st.id] || {}).data || {};
  const body = $('#stageBody');
  body.innerHTML = `
    <div class="form-list">本阶段对应 V5 表单：<b>${st.forms.map(esc).join('、')}</b> ｜ <a href="#" id="openTpl" style="color:var(--green-700)">查看空白模板 →</a></div>
    <div class="grid">${st.fields.map(f => renderField(f, data[f.key])).join('')}</div>
      <div style="display:flex;gap:10px;margin-top:14px;align-items:center">
      <button class="btn" id="saveStage">保存本阶段登记</button>
      ${st.id < 8 ? `<button class="btn amber" id="advStage">推进到「${esc((state.stages.find(s=>s.id===st.id+1)||st).name)}」 →</button>` : ''}
      <span id="stageUpd" style="font-size:12px;color:var(--muted)">${state.current.stages[st.id]?('上次更新：'+esc(state.current.stages[st.id].updated_at)+' · '+esc(state.current.stages[st.id].operator||'')):''}</span>
    </div>`;
  $('#openTpl').addEventListener('click', e => { e.preventDefault(); const file = st.form_file; closeDrawer(); switchView('forms'); setTimeout(()=>selectForm(file), 80); });
  $('#saveStage').addEventListener('click', () => saveStage(st));
  const adv = $('#advStage');
  if (adv) adv.addEventListener('click', () => advanceStage(st));
}

function renderField(f, v) {
  const lab = `<label>${esc(f.label)}${f.required?' *':''}</label>`;
  let ctrl = '';
  if (f.type === 'textarea') {
    ctrl = `<textarea data-k="${f.key}" placeholder="${esc(f.placeholder||'')}">${esc(v||'')}</textarea>`;
  } else if (f.type === 'select') {
    ctrl = `<select data-k="${f.key}"><option value=""></option>${f.options.map(o=>`<option ${v===o?'selected':''}>${esc(o)}</option>`).join('')}</select>`;
  } else if (f.type === 'radio') {
    ctrl = `<div class="radio-row">${f.options.map(o=>`<label><input type="radio" name="${f.key}" value="${esc(o)}" ${v===o?'checked':''}>${esc(o)}</label>`).join('')}</div>`;
  } else if (f.type === 'checkbox') {
    const arr = Array.isArray(v) ? v : (v ? [v] : []);
    ctrl = `<div class="check-row">${f.options.map(o=>`<label><input type="checkbox" data-k="${f.key}" value="${esc(o)}" ${arr.includes(o)?'checked':''}>${esc(o)}</label>`).join('')}</div>`;
  } else if (f.type === 'number') {
    ctrl = `<input type="number" data-k="${f.key}" value="${esc(v||'')}" placeholder="${esc(f.placeholder||'')}">${f.unit?`<span style="margin-left:6px;color:var(--muted)">${esc(f.unit)}</span>`:''}`;
  } else if (f.type === 'date') {
    ctrl = `<input type="date" data-k="${f.key}" value="${esc(v||'')}">`;
  } else {
    ctrl = `<input type="text" data-k="${f.key}" value="${esc(v||'')}" placeholder="${esc(f.placeholder||'')}">`;
  }
  const span = (f.type === 'textarea' || f.type === 'checkbox' || f.type === 'radio') ? 'full' : '';
  return `<div class="field ${span}">${lab}${ctrl}</div>`;
}

function gatherStage(st) {
  const data = {};
  st.fields.forEach(f => {
    if (f.type === 'checkbox') data[f.key] = $$(`[data-k="${f.key}"]:checked`).map(x => x.value);
    else if (f.type === 'radio') { const el = $(`[name="${f.key}"]:checked`); data[f.key] = el ? el.value : ''; }
    else { const el = $(`[data-k="${f.key}"]`); if (el) data[f.key] = el.value; }
  });
  return data;
}
async function saveStage(st) {
  const data = gatherStage(st);
  await api('PUT', `/customers/${state.current.customer.id}/stage/${st.id}`, { data, operator: state.operator });
  state.current.stages[st.id] = { data, operator: state.operator, updated_at: new Date().toLocaleString('zh-CN') };
  toast(`已保存【${st.name}】`); renderStageBody();
  $$('#stageTabs .stage-tab').forEach(x => x.classList.toggle('done', !!state.current.stages[+x.dataset.st]));
}
async function advanceStage(st) {
  const next = st.id + 1;
  const r = await api('PUT', `/customers/${state.current.customer.id}`, { current_stage: next, operator: state.operator });
  if (r.error) return toast(r.error);
  state.current.customer.current_stage = next; state.activeStage = next;
  toast(`已推进到【${stageName(next)}】`); renderDetail();
}
async function saveProfile() {
  const c = state.current.customer;
  const payload = {};
  $$('[data-p]').forEach(el => payload[el.dataset.p] = el.value);
  payload.current_stage = +$('#pStage').value;
  payload.operator = state.operator;
  const r = await api('PUT', `/customers/${c.id}`, payload);
  if (r.error) return toast(r.error);
  Object.assign(c, payload); toast('档案已保存'); renderDetail();
}

// ---------------- 预约线索 ----------------
async function renderContacts() {
  const contacts = await api('GET', '/contacts');
  const rows = contacts.map(c => `
    <tr>
      <td>${esc(c.name)}</td>
      <td>${esc(c.phone)}</td>
      <td>${esc(c.service || '-')}</td>
      <td>${esc(c.note || '-')}</td>
      <td><span class="status-pill st-lead">${esc(c.status || '待跟进')}</span></td>
      <td>${esc(c.created_at || '')}</td>
    </tr>
  `).join('');
  $('#app').innerHTML = `
    <div class="toolbar">
      <h3 style="font-family:var(--font-serif);font-size:18px;color:var(--green-900)">官网预约线索</h3>
      <span class="spacer"></span>
      <span style="color:var(--muted);font-size:13px">共 ${contacts.length} 条</span>
    </div>
    <table class="price-table">
      <thead><tr>
        <th>姓名</th><th>电话</th><th>服务类型</th><th>项目描述</th><th>状态</th><th>提交时间</th>
      </tr></thead>
      <tbody>${rows || '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:40px">暂无预约线索</td></tr>'}</tbody>
    </table>
  `;
}

// ---------------- 报价台 ----------------
async function ensureQuoteRefs() {
  if (!state.settings) state.settings = await api('GET', '/settings');
  if (!state.categories.length) state.categories = await api('GET', '/prices/categories');
  if (!state.prices.length) state.prices = await api('GET', '/prices');
}
async function renderQuote() {
  await ensureQuoteRefs();
  state.customers = await api('GET', '/customers');
  const q = state.quote;
  const s = state.settings;
  if (!q.params.transport_rate) q.params = {
    area: '', design_fee: '', margin: +s.default_margin || 30,
    transport_rate: +s.transport_rate * 100, mgmt_rate: +s.mgmt_rate * 100,
    tax_rate: +s.tax_rate * 100, discount: 0
  };
  const tiers = (s.margin_tiers || '').split(',').map(x => x.trim()).filter(Boolean).map(Number);
  let pmList = []; try { pmList = JSON.parse(s.payment_methods || '[]'); } catch { pmList = []; }
  if (!q.payment_method && pmList.length) q.payment_method = pmList[0].label;
  const app = $('#app');
  app.innerHTML = `
    <div class="quote-wrap">
      <div class="q-left">
        <div class="section">
          <h3>① 选择客户</h3>
          <select id="qCustomer" class="wfull">
            <option value="">— 请选择客户（面积会自动带入）—</option>
            ${state.customers.map(c=>`<option value="${c.id}" ${q.customerId==c.id?'selected':''}>${esc(c.name)}（${esc(stageName(c.current_stage))}）</option>`).join('')}
          </select>
        </div>
        <div class="section">
          <h3>② 上传 / 粘贴方案清单</h3>
          <div class="hint">每行一项：<b>名称[,规格][,数量][,单价]</b>。示例：<code>造型黑松,H1.5m,2</code> 或 <code>绣球 2加仑 5</code>。系统自动匹配价格库带出单价，未填数量默认 1。</div>
          ${can('price') ? `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 12px;margin:0 0 10px;border:1px solid var(--border);border-radius:8px;background:var(--green-50);font-size:12px;color:var(--muted)">
            <span>💡 清单单价来自<b>价格库</b>，价格有变动可直接在这里维护</span>
            <button class="btn sm" id="qEditPrices">💰 价格库 · 编辑 / 批量上传</button>
          </div>` : ''}
          <textarea id="qPaste" class="q-paste" placeholder="造型黑松,H1.5m,2&#10;绣球,2加仑,5&#10;防腐木地板,,8&#10;自动滴灌系统,,1&#10;营养种植土,,6"></textarea>
          <div class="q-paste-actions">
            <label class="btn sm ghost file-btn">⬆ 上传CSV/TXT<input type="file" id="qFile" accept=".csv,.txt" hidden></label>
            <button class="btn sm" id="qParse">🔍 解析清单</button>
            <span class="q-quickadd">
              <select id="qPick" class="wfull"><option value="">＋ 从价格库快速添加…</option>
                ${state.prices.map(p=>`<option value="${p.id}">${esc(p.category)} · ${esc(p.name)} ${esc(p.spec||'')}（¥${fmt(p.unit_price)}/${esc(p.unit)}）</option>`).join('')}
              </select>
            </span>
          </div>
          <div id="qUnmatched"></div>
        </div>
        <div class="section">
          <h3>③ 明细（可编辑）</h3>
          <div id="qItems"></div>
          <button class="btn sm ghost" id="qAddRow" style="margin-top:8px">＋ 手动添加一行</button>
        </div>
      </div>
      <div class="q-right">
        <div class="section q-params">
          <h3>④ 计价参数</h3>
          <div class="pfield"><label>毛利率档位</label>
            <select id="pMargin" class="wfull">
              ${tiers.map(t=>`<option value="${t}" ${+q.params.margin===t?'selected':''}>${t}%</option>`).join('')}
              <option value="custom" ${!tiers.includes(+q.params.margin)?'selected':''}>自定义…</option>
            </select>
          </div>
          <div class="pfield" id="pMarginCustomWrap" style="${tiers.includes(+q.params.margin)?'display:none':''}"><label>自定义毛利率(%)</label><input type="number" id="pMarginCustom" value="${tiers.includes(+q.params.margin)?'':esc(q.params.margin)}" min="0" max="95"></div>
          <div class="pfield"><label>付款方式</label>
            <input list="pmDataList" id="pPayment" class="wfull" value="${esc(q.payment_method || '')}" placeholder="可直接输入，或点选已有方案">
            <datalist id="pmDataList">
              ${pmList.map(p=>`<option value="${esc(p.label)}">${esc(p.label)} ｜ ${esc(p.note||'')}</option>`).join('')}
            </datalist>
          </div>
          <div class="pfield"><label>阳台面积(㎡)</label><input type="number" id="pArea" value="${esc(q.params.area)}" placeholder="用于估算设计费"></div>
          <div class="pfield"><label>设计费(元)</label><input type="number" id="pDesign" value="${esc(q.params.design_fee)}" placeholder="留空=面积×${s.design_fee_per_sqm}(保底${s.design_fee_min})"></div>
          <div class="pfield"><label>运输安装费率(%)</label><input type="number" id="pTrans" value="${esc(q.params.transport_rate)}"></div>
          <div class="pfield"><label>项目管理费率(%)</label><input type="number" id="pMgmt" value="${esc(q.params.mgmt_rate)}"></div>
          <div class="pfield"><label>税率(%)</label><input type="number" id="pTax" value="${esc(q.params.tax_rate)}"></div>
          <div class="pfield"><label>优惠减免(元)</label><input type="number" id="pDisc" value="${esc(q.params.discount)}"></div>
        </div>
        <div class="section q-summary" id="qSummary"></div>
        <div class="section">
          <button class="btn wfull" id="qSave">💾 保存报价单</button>
          <button class="btn amber wfull" id="qSavePrint" style="margin-top:8px">💾 保存并打印报价单</button>
        </div>
      </div>
    </div>`;
  $('#qCustomer').addEventListener('change', onQuoteCustomerChange);
  const qep = $('#qEditPrices');
  if (qep) qep.addEventListener('click', () => switchView('prices'));
  $('#qFile').addEventListener('change', onQuoteFile);
  $('#qParse').addEventListener('click', onQuoteParse);
  $('#qAddRow').addEventListener('click', () => { q.items.push({ category: state.categories[0]||'植物-其他', name:'', spec:'', unit:'项', qty:1, cost_price:0, unit_price:0, matched:true }); renderQuoteItems(); });
  $('#qPick').addEventListener('change', e => {
    const p = state.prices.find(x => x.id == e.target.value);
    if (p) { q.items.push({ price_id:p.id, category:p.category, name:p.name, spec:p.spec, unit:p.unit, qty:1, cost_price: p.cost_price, unit_price: p.cost_price, matched:true }); renderQuoteItems(); }
    e.target.value = '';
  });
  // 利润率档位
  const onMarginChange = () => {
    const sel = $('#pMargin').value;
    const isCustom = sel === 'custom';
    $('#pMarginCustomWrap').style.display = isCustom ? '' : 'none';
    q.params.margin = isCustom ? num($('#pMarginCustom').value) : +sel;
    renderQuoteItems(); // 重新计算左侧明细售价与小计
    syncQuoteParams();
  };
  $('#pMargin').addEventListener('change', onMarginChange);
  $('#pMarginCustom').addEventListener('input', onMarginChange);
  $('#pPayment').addEventListener('input', e => { q.payment_method = e.target.value; });
  ['pArea','pDesign','pTrans','pMgmt','pTax','pDisc','pMarginCustom'].forEach(id => $('#'+id).addEventListener('input', syncQuoteParams));
  $('#qSave').addEventListener('click', () => saveQuote(false));
  $('#qSavePrint').addEventListener('click', () => saveQuote(true));
  if (q.customerId) onQuoteCustomerChange(); else renderQuoteItems();
}
function onQuoteCustomerChange() {
  const q = state.quote; q.customerId = $('#qCustomer').value;
  const c = state.customers.find(x => x.id == q.customerId);
  if (c && c.balcony_area && !$('#pArea').value) { $('#pArea').value = c.balcony_area; }
  syncQuoteParams();
}
function onQuoteFile(e) {
  const file = e.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = () => { $('#qPaste').value = String(reader.result || ''); toast('已读取文件，点“解析清单”'); };
  reader.readAsText(file, 'utf-8');
}
async function onQuoteParse() {
  const text = $('#qPaste').value.trim();
  if (!text) return toast('请先粘贴或上传清单');
  const d = await api('POST', '/quotes/parse', { text });
  state.quote.items = (d.items || []).map(it => ({ ...it }));
  const un = d.unmatched || [];
  $('#qUnmatched').innerHTML = un.length
    ? `<div class="q-warn">⚠ ${un.length} 行未匹配到价格库（可手动添加或补价）：<br>${un.map(esc).join('<br>')}</div>` : '';
  renderQuoteItems();
  toast(`已解析 ${state.quote.items.length} 项`);
}
function marginMult() {
  const m = num(state.quote.params.margin);
  const fr = m > 1 ? m / 100 : m;
  return 1 / (1 - Math.min(Math.max(fr, 0), 0.95));
}
function itemSell(it) {
  const cost = num(it.cost_price) || num(it.unit_price) || 0;
  return Math.round(cost * marginMult() * 100) / 100;
}
function renderQuoteItems() {
  const q = state.quote;
  const box = $('#qItems');
  if (!q.items.length) { box.innerHTML = '<div class="empty">暂无明细，粘贴清单解析或手动添加</div>'; syncQuoteParams(); return; }
  const mult = marginMult();
  box.innerHTML = `
    <table class="q-items-table">
      <thead><tr><th>类别</th><th>名称</th><th>规格</th><th>数量</th><th>单位</th><th>成本单价</th><th>售价(×${mult.toFixed(3)})</th><th>小计</th><th></th></tr></thead>
      <tbody>
        ${q.items.map((it,i)=>`
          <tr data-i="${i}" class="${it.matched===false?'unmatched':''}">
            <td><select data-f="category" class="cell">${state.categories.map(c=>`<option ${it.category===c?'selected':''}>${esc(c)}</option>`).join('')}${state.categories.includes(it.category)?'':`<option selected>${esc(it.category)}</option>`}</select></td>
            <td><input data-f="name" class="cell" value="${esc(it.name)}"></td>
            <td><input data-f="spec" class="cell sm" value="${esc(it.spec||'')}"></td>
            <td><input data-f="qty" type="number" class="cell xs" value="${esc(it.qty)}"></td>
            <td><input data-f="unit" class="cell xs" value="${esc(it.unit||'')}"></td>
            <td><input data-f="cost_price" type="number" class="cell sm" value="${esc(it.cost_price)}"></td>
            <td class="q-sub">¥${fmt(itemSell(it))}</td>
            <td class="q-sub2">¥${fmt(num(it.qty)*itemSell(it))}</td>
            <td><button class="q-del" data-del="${i}">×</button></td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  $$('#qItems [data-f]').forEach(el => el.addEventListener('input', e => {
    const tr = e.target.closest('tr'); const i = +tr.dataset.i; const f = e.target.dataset.f;
    q.items[i][f] = (f==='qty'||f==='cost_price') ? e.target.value : e.target.value;
    if (f==='qty' || f==='cost_price') {
      tr.querySelector('.q-sub').textContent = '¥'+fmt(itemSell(q.items[i]));
      tr.querySelector('.q-sub2').textContent = '¥'+fmt(num(q.items[i].qty)*itemSell(q.items[i]));
      syncQuoteParams();
    }
  }));
  $$('#qItems [data-del]').forEach(b => b.addEventListener('click', () => { q.items.splice(+b.dataset.del,1); renderQuoteItems(); }));
  syncQuoteParams();
}
function catGroup(cat) { const p = (cat||'').split('-')[0]; return ({ '植物':'plant', '硬景':'hardscape', '辅材':'soil', '水电':'mep' })[p] || 'plant'; }
function computeQuote() {
  const q = state.quote; const s = state.settings;
  const g = { plant:0, hardscape:0, soil:0, mep:0 };
  q.items.forEach(it => { g[catGroup(it.category)] += num(it.qty)*itemSell(it); });
  const area = num($('#pArea')?.value);
  let design = $('#pDesign')?.value;
  design = (design==='' || design==null) ? Math.max(area*num(s.design_fee_per_sqm), num(s.design_fee_min)) : num(design);
  const matBase = g.plant + g.hardscape + g.soil + g.mep;
  const tr = num($('#pTrans')?.value)/100;
  const transport = matBase * tr;
  const subtotal = design + matBase + transport;
  const mr = num($('#pMgmt')?.value)/100;
  const mgmt = subtotal * mr;
  const txr = num($('#pTax')?.value)/100;
  const tax = (subtotal + mgmt) * txr;
  const disc = num($('#pDisc')?.value);
  const total = subtotal + mgmt + tax - disc;
  const margin = num(state.quote.params.margin);
  return { area, design, plant:g.plant, hardscape:g.hardscape, soil:g.soil, mep:g.mep, transport, tr, subtotal, mgmt, mr, tax, txr, disc, total, margin, mult: marginMult() };
}
function syncQuoteParams() {
  const c = computeQuote();
  const row = (l,v)=>`<div class="sum-row"><span>${l}</span><b>¥${fmt(v)}</b></div>`;
  $('#qSummary').innerHTML = `
    <h3>报价合计</h3>
    ${row('1. 设计费', c.design)}
    ${row('2. 硬景施工费', c.hardscape)}
    ${row('3. 植物费用', c.plant)}
    ${row('4. 土壤及辅材', c.soil)}
    ${row('5. 水电工程', c.mep)}
    ${row(`6. 运输安装费 (${(c.tr*100).toFixed(1)}%)`, c.transport)}
    ${row(`7. 项目管理费 (${(c.mr*100).toFixed(1)}%)`, c.mgmt)}
    ${row(`8. 税金 (${(c.txr*100).toFixed(1)}%)`, c.tax)}
    ${c.disc?`<div class="sum-row"><span>优惠减免</span><b>-¥${fmt(c.disc)}</b></div>`:''}
    <div class="sum-row" style="color:var(--muted)"><span>毛利率 / 倍率</span><b>${c.margin}% × ${c.mult.toFixed(3)}</b></div>
    <div class="sum-total"><span>合计</span><b>¥${fmt(c.total)}</b></div>`;
}
function collectQuotePayload() {
  const q = state.quote;
  return {
    customer_id: q.customerId ? +q.customerId : null,
    title: '阳台花园项目报价',
    items: q.items.map(it => ({ price_id: it.price_id||null, category: it.category, name: it.name, spec: it.spec, unit: it.unit, qty: num(it.qty), cost_price: num(it.cost_price), unit_price: num(it.cost_price), matched: it.matched!==false })),
    area: num($('#pArea').value),
    margin: num(q.params.margin),
    payment_method: q.payment_method || '',
    design_fee: $('#pDesign').value === '' ? '' : num($('#pDesign').value),
    transport_rate: num($('#pTrans').value)/100,
    mgmt_rate: num($('#pMgmt').value)/100,
    tax_rate: num($('#pTax').value)/100,
    discount: num($('#pDisc').value),
  };
}
async function saveQuote(thenPrint) {
  const q = state.quote;
  if (!q.customerId) return toast('请先选择客户');
  if (!q.items.length) return toast('请先添加报价明细');
  const payload = collectQuotePayload();
  const r = await api('POST', '/quotes', payload);
  if (r.error) return toast(r.error);
  state.lastQuoteId = r.id;
  toast('报价单已保存：' + r.quote_no);
  if (thenPrint) printQuote(r.id);
  openMaterialPrep(r.id);
}

// ---------------- 物料准备清单 ----------------
const TOOL_PRESETS = {
  "阳台花园/露台造景": ["修枝剪", "小锄头/铲子", "水平尺", "无纺布/保湿棉", "电钻(挂壁固定)", "安全帽"],
  "庭院/别墅花园": ["铁锹", "修枝剪(大)", "手锯", "水平仪", "水泥/砂浆工具", "水管/水带", "劳保鞋"],
  "室内绿植软装": ["托盘/接水盘", "花艺剪", "扎带", "气泡膜(搬运保护)", "拖把", "围裙"],
};
const TOOL_COMMON = ["园艺手套", "喷壶", "卷尺", "美工刀", "垃圾袋", "抹布/毛巾", "扎带/麻绳"];
function toolPresetFor(type) {
  const base = TOOL_COMMON.slice();
  (TOOL_PRESETS[type] || []).forEach(t => { if (!base.includes(t)) base.push(t); });
  return base;
}
let _mpState = { id: null, materials: [], tools: [], type: "", note: "", toolsDirty: false };
async function openMaterialPrep(quoteId) {
  _mpState = { id: quoteId, materials: [], tools: [], type: "", note: "", toolsDirty: false };
  let overlay = document.getElementById('mpOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'mpOverlay';
    overlay.className = 'mp-overlay';
    document.body.appendChild(overlay);
  }
  overlay.innerHTML = `
    <div class="mp-modal">
      <div class="mp-head">
        <h2>📦 物料准备清单</h2>
        <span class="mp-sub" id="mpQuoteNo"></span>
        <button class="close" id="mpClose">×</button>
      </div>
      <div class="mp-body">
        <div class="mp-bar">
          <label>项目类型</label>
          <select id="mpType" class="wfull sm">
            <option value="">— 请选择 —</option>
            <option ${_mpState.type==="阳台花园/露台造景"?'selected':''}>阳台花园/露台造景</option>
            <option ${_mpState.type==="庭院/别墅花园"?'selected':''}>庭院/别墅花园</option>
            <option ${_mpState.type==="室内绿植软装"?'selected':''}>室内绿植软装</option>
          </select>
          <label class="file-btn btn sm ghost">⬆ 上传报价单解析<input type="file" id="mpUpload" accept="image/*,.csv,.txt,.xlsx,.xls" hidden></label>
          <span id="mpUploadHint" class="hint">支持 图片/Excel/CSV 自动识别物料</span>
        </div>
        <div class="mp-cols">
          <div class="mp-col">
            <h3>① 物料清单 <button class="btn sm ghost" id="mpAddMat">＋ 加一行</button></h3>
            <table class="mp-table"><thead><tr><th>已备</th><th>名称</th><th>规格</th><th>数量</th><th>单位</th><th></th></tr></thead>
              <tbody id="mpMatBody"></tbody></table>
          </div>
          <div class="mp-col">
            <h3>② 基础工具（按项目选配）</h3>
            <div id="mpTools" class="mp-tools"><div class="empty">请先选择项目类型</div></div>
          </div>
        </div>
        <div class="pfield"><label>备注</label><textarea id="mpNote" class="wfull" rows="2" placeholder="如：周三上午进场，货车限高2.2m"></textarea></div>
      </div>
      <div class="mp-foot">
        <span id="mpStat" class="hint"></span>
        <button class="btn sm ghost" id="mpPrint">🖨 打印清单</button>
        <button class="btn" id="mpSave">💾 保存</button>
      </div>
    </div>`;
  overlay.style.display = 'flex';
  $('#mpClose').addEventListener('click', () => overlay.style.display = 'none');
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.style.display = 'none'; });

  // 加载数据
  toast('加载物料清单...');
  const data = await api('GET', '/quotes/' + quoteId + '/material-prep');
  if (data.error) { toast(data.error); return; }
  _mpState.materials = data.materials || [];
  _mpState.tools = data.tools || [];
  _mpState.type = data.project_type || "";
  _mpState.note = data.note || "";
  $('#mpQuoteNo').textContent = '单号 #' + quoteId;
  const sel = $('#mpType');
  sel.value = _mpState.type;
  $('#mpNote').value = _mpState.note;
  renderMatBody();
  renderTools();

  sel.addEventListener('change', () => {
    _mpState.type = sel.value;
    if (!_mpState.toolsDirty) { _mpState.tools = toolPresetFor(_mpState.type).map(n => ({ name: n, selected: false })); renderTools(); }
  });
  $('#mpAddMat').addEventListener('click', () => { _mpState.materials.push({ name: '', spec: '', unit: '项', qty: 1, prepared: false }); renderMatBody(); });
  $('#mpUpload').addEventListener('change', onMpUpload);
  $('#mpSave').addEventListener('click', () => mpSave(overlay));
  $('#mpPrint').addEventListener('click', () => mpPrint());
}
function renderMatBody() {
  const body = $('#mpMatBody'); if (!body) return;
  if (!_mpState.materials.length) { body.innerHTML = '<tr><td colspan="6" class="empty">暂无物料，点「上传报价单解析」或「加一行」</td></tr>'; return; }
  body.innerHTML = _mpState.materials.map((m, i) => `
    <tr data-i="${i}">
      <td style="text-align:center"><input type="checkbox" class="mp-prep" ${m.prepared ? 'checked' : ''}></td>
      <td><input class="mp-name wfull" value="${esc(m.name)}" placeholder="物料名称"></td>
      <td><input class="mp-spec wfull" value="${esc(m.spec)}" placeholder="规格"></td>
      <td><input class="mp-qty" type="number" min="0" style="width:64px" value="${m.qty}"></td>
      <td><input class="mp-unit" style="width:54px" value="${esc(m.unit)}"></td>
      <td><button class="btn sm ghost mp-del">×</button></td>
    </tr>`).join('');
  $$('#mpMatBody .mp-del').forEach(b => b.addEventListener('click', () => { _mpState.materials.splice(+b.closest('tr').dataset.i, 1); renderMatBody(); }));
}
function renderTools() {
  const box = $('#mpTools'); if (!box) return;
  const preset = (_mpState.tools && _mpState.tools.length) ? _mpState.tools : toolPresetFor(_mpState.type).map(n => ({ name: n, selected: false }));
  if (!preset.length) { box.innerHTML = '<div class="empty">请先选择项目类型</div>'; return; }
  box.innerHTML = preset.map((t, i) => `
    <label class="mp-tool"><input type="checkbox" data-i="${i}" ${t.selected ? 'checked' : ''}> ${esc(t.name)}</label>`).join('');
  $$('#mpTools input').forEach(c => c.addEventListener('change', () => { _mpState.toolsDirty = true; _mpState.tools[+c.dataset.i].selected = c.checked; }));
}
async function onMpUpload(e) {
  const file = e.target.files[0]; if (!file) return;
  const isImg = file.type.startsWith('image/');
  const isExcel = /\.xlsx?$/i.test(file.name);
  $('#mpUploadHint').textContent = '解析中...';
  try {
    let payload = { filename: file.name };
    if (isImg || isExcel) {
      const b64 = await readFileAsDataURL(file);
      if (isImg) payload.file = b64; else payload.file = b64.split(',')[1];
    } else {
      payload.text = await file.text();
    }
    const r = await api('POST', '/material-prep/parse', payload);
    if (r.error) { toast(r.error); $('#mpUploadHint').textContent = '支持 图片/Excel/CSV 自动识别物料'; return; }
    _mpState.materials = r.materials || [];
    _mpState.type = ""; $('#mpType').value = "";
    renderMatBody();
    $('#mpUploadHint').textContent = '已解析 ' + (_mpState.materials.length) + ' 项物料';
    toast('已解析 ' + _mpState.materials.length + ' 项物料');
  } catch (err) {
    toast('解析失败：' + (err && err.message ? err.message : String(err)));
    $('#mpUploadHint').textContent = '支持 图片/Excel/CSV 自动识别物料';
  }
}
function mpCollect() {
  const mats = $$('#mpMatBody tr[data-i]').map(tr => ({
    name: tr.querySelector('.mp-name').value.trim(),
    spec: tr.querySelector('.mp-spec').value.trim(),
    qty: num(tr.querySelector('.mp-qty').value),
    unit: tr.querySelector('.mp-unit').value.trim() || '项',
    prepared: tr.querySelector('.mp-prep').checked,
  })).filter(m => m.name);
  const tools = (_mpState.tools || []).map((t, i) => {
    const cb = document.querySelector(`#mpTools input[data-i="${i}"]`);
    return { name: t.name, selected: cb ? cb.checked : t.selected };
  });
  return { project_type: $('#mpType').value, note: $('#mpNote').value, materials: mats, tools };
}
async function mpSave(overlay) {
  const body = mpCollect();
  const r = await api('PUT', '/quotes/' + _mpState.id + '/material-prep', body);
  if (r.error) return toast(r.error);
  toast('物料准备清单已保存');
}
function mpPrint() {
  const body = mpCollect();
  const prepared = body.materials.filter(m => m.prepared).length;
  const rows = body.materials.map(m => `<tr><td style="text-align:center">${m.prepared ? '✔' : '☐'}</td><td>${esc(m.name)}</td><td>${esc(m.spec)}</td><td>${m.qty}</td><td>${esc(m.unit)}</td></tr>`).join('') || '<tr><td colspan="5">（无）</td></tr>';
  const tools = body.tools.filter(t => t.selected).map(t => esc(t.name)).join('、') || '（未选配）';
  const w = window.open('', '_blank');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>物料准备清单</title>
  <style>body{font-family:-apple-system,"Microsoft YaHei",sans-serif;padding:30px;color:#222}
  h1{font-size:20px;border-bottom:2px solid #2e7d4f;padding-bottom:8px}
  .meta{color:#666;margin:8px 0 18px;font-size:13px}
  h3{font-size:15px;margin:18px 0 8px;color:#2e7d4f}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{border:1px solid #ddd;padding:6px 8px;text-align:left}
  th{background:#f4f7f2}
  .tools{background:#fafafa;padding:10px;border-radius:6px;font-size:14px}
  .foot{margin-top:24px;color:#999;font-size:12px}</style></head>
  <body><h1>📦 物料准备清单</h1>
  <div class="meta">报价单号 #${_mpState.id} ｜ 项目类型：${esc(body.project_type || '未指定')} ｜ 物料已备 ${prepared}/${body.materials.length} ｜ 生成时间：${new Date().toLocaleString('zh-CN')}</div>
  <h3>① 物料清单</h3>
  <table><thead><tr><th style="width:48px">已备</th><th>名称</th><th>规格</th><th>数量</th><th>单位</th></tr></thead><tbody>${rows}</tbody></table>
  <h3>② 基础工具（进场携带）</h3>
  <div class="tools">${tools}</div>
  ${body.note ? `<h3>备注</h3><p>${esc(body.note)}</p>` : ''}
  <div class="foot">绿趣植物空间艺术 · 进场施工前物料核对单</div>
  <script>window.onload=()=>{window.print();}</script></body></html>`);
  w.document.close();
}
function printQuote(id) {
  window.open(`${API}/quotes/${id}/print?token=${encodeURIComponent(state.token)}`, '_blank');
}

// ---------------- 进度看板 ----------------
async function renderKanban() {
  state.customers = await api('GET', '/customers');
  const f = state.filters;
  const groups = {}; state.stages.forEach(s => groups[s.id] = []);
  state.customers.forEach(c => {
    if (f.owner && (c.owner || '') !== f.owner) return;
    if (f.q && !`${c.name}${c.phone}`.includes(f.q)) return;
    (groups[c.current_stage] || (groups[c.current_stage] = [])).push(c);
  });
  const app = $('#app');
  app.innerHTML = `
    <div class="toolbar">
      <input class="search" id="kQ" placeholder="搜索客户" value="${esc(f.q)}">
      <select id="kOwner"><option value="">全部负责人</option>${[...new Set(state.customers.map(c=>c.owner).filter(Boolean))].map(o=>`<option ${f.owner==o?'selected':''}>${esc(o)}</option>`).join('')}</select>
      <div class="spacer"></div>
      <span style="color:var(--muted);font-size:12px">共 ${state.customers.length} 个客户</span>
    </div>
    <div class="kanban">
      ${state.stages.map(s => `
        <div class="kcol">
          <h3><span>${s.id}. ${esc(s.name)}</span><span class="count">${groups[s.id].length}</span></h3>
          ${groups[s.id].map(c => `
            <div class="kcard">
              <div class="kname">${esc(c.name||'未命名')}</div>
              <div class="kmeta">
                ${c.owner?`<span class="tag">${esc(c.owner)}</span>`:''}
                ${c.budget_range?`<span class="tag">${esc(c.budget_range)}</span>`:''}
                <span class="status-pill ${STATUS_CLASS[c.status]||'st-lead'}">${esc(c.status||'线索')}</span>
              </div>
              <div class="krow">
                ${c.current_stage<8?`<button class="btn sm amber" data-adv="${c.id}">推进→</button>`:''}
                <button class="btn sm ghost" data-open="${c.id}">打开</button>
              </div>
            </div>`).join('') || '<div style="color:var(--muted);font-size:12px;padding:8px">空</div>'}
        </div>`).join('')}
    </div>`;
  $('#kQ').addEventListener('input', e => { f.q = e.target.value; renderKanban(); });
  $('#kOwner').addEventListener('change', e => { f.owner = e.target.value; renderKanban(); });
  $$('[data-open]').forEach(b => b.addEventListener('click', () => openCustomer(+b.dataset.open)));
  $$('[data-adv]').forEach(b => b.addEventListener('click', async () => {
    const id = +b.dataset.adv; const c = state.customers.find(x => x.id === id);
    if (c.current_stage >= 8) return;
    await api('PUT', `/customers/${id}`, { current_stage: c.current_stage + 1, operator: state.operator });
    toast('已推进'); renderKanban();
  }));
}

// ---------------- 表单模板库 ----------------
async function renderForms() {
  const idx = await api('GET', '/forms');
  const app = $('#app');
  app.innerHTML = `
    <div class="toolbar"><b style="color:var(--green-900)">V5 全流程 55 份表单 · 点击查看 / 打印 / 导出</b></div>
    <div class="forms-layout">
      <div class="forms-side" id="formsSide">
        ${idx.map(g => `
          <div class="fg">
            <div class="fg-title">${g.stage_id}. ${esc(g.stage_name)}</div>
            ${g.forms.map(fm => `<div class="fi" data-file="${esc(g.file)}">${esc(fm)}</div>`).join('')}
          </div>`).join('')}
      </div>
      <div class="form-view" id="formView"><div class="empty">← 从左侧选择一份表单查看</div></div>
    </div>`;
  $$('#formsSide .fi').forEach(el => el.addEventListener('click', () => selectForm(el.dataset.file)));
}
async function selectForm(file) {
  $$('#formsSide .fi').forEach(x => x.classList.toggle('active', x.dataset.file === file));
  const d = await api('GET', '/forms/' + encodeURIComponent(file));
  const raw = d.raw || '';
  $('#formView').innerHTML = `
    <div style="display:flex;gap:10px;margin-bottom:14px">
      <button class="btn sm" id="printF">🖨 打印</button>
      <button class="btn sm ghost" id="dlF">⬇ 导出 Markdown</button>
    </div>
    <div id="formHtml">${d.html}</div>`;
  $('#printF').addEventListener('click', () => {
    const w = window.open('', '_blank'); w.document.write(`<html><head><title>${esc(file)}</title><style>body{font-family:sans-serif;padding:30px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:6px}@media print{button{display:none}}</style></head><body><button onclick="window.print()">打印</button>${d.html}</body></html>`); w.document.close();
  });
  $('#dlF').addEventListener('click', () => download(file, raw, 'text/markdown'));
}
function download(name, content, mime) {
  const blob = new Blob([content], { type: mime + ';charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

// ---------------- 数据统计 ----------------
async function renderStats() {
  const s = await api('GET', '/stats');
  const maxV = Math.max(1, ...Object.values(s.by_stage), ...Object.values(s.by_source), ...Object.values(s.by_owner), ...Object.values(s.by_status));
  const bar = (label, val) => `<div class="bar-row"><span class="bl">${esc(label)}</span><div class="bar-track"><div class="bar-fill" style="width:${val/maxV*100}%"></div></div><span class="bv">${val}</span></div>`;
  const app = $('#app');
  app.innerHTML = `
    <div class="stat-cards">
      <div class="stat-card"><div class="num">${s.total}</div><div class="lbl">客户总数</div></div>
      <div class="stat-card"><div class="num">${s.deal_count}</div><div class="lbl">成交客户</div></div>
      <div class="stat-card"><div class="num">${(s.conversion*100).toFixed(0)}%</div><div class="lbl">线索转化率</div></div>
      <div class="stat-card"><div class="num">¥${fmt0(s.total_quote)}</div><div class="lbl">累计报价额</div></div>
    </div>
    <div class="toolbar">
      <b style="color:var(--green-900)">数据导出</b>
      <div class="spacer"></div>
      <button class="btn sm" id="exCsv">⬇ 导出 CSV（Excel）</button>
      <button class="btn sm ghost" id="exJson">⬇ 导出 JSON 备份</button>
    </div>
    <div class="section"><h3>按阶段分布</h3>${Object.keys(s.by_stage).sort().map(k=>bar(stageName(k), s.by_stage[k])).join('')}</div>
    <div class="section"><h3>按来源渠道</h3>${Object.entries(s.by_source).sort((a,b)=>b[1]-a[1]).map(([k,v])=>bar(k,v)).join('')}</div>
    <div class="section"><h3>按负责人</h3>${Object.entries(s.by_owner).sort((a,b)=>b[1]-a[1]).map(([k,v])=>bar(k,v)).join('')}</div>
    <div class="section"><h3>按状态</h3>${Object.entries(s.by_status).map(([k,v])=>bar(k,v)).join('')}</div>
    <div class="section"><h3>经营概览</h3>
      <div class="bar-row"><span class="bl">累计报价</span><div class="bar-track"><div class="bar-fill" style="width:100%"></div></div><span class="bv">¥${fmt0(s.total_quote)}</span></div>
      <div class="bar-row"><span class="bl">累计已收</span><div class="bar-track"><div class="bar-fill" style="width:${s.total_quote?Math.min(100,s.total_received/s.total_quote*100):0}%"></div></div><span class="bv">¥${fmt0(s.total_received)}</span></div>
      <div class="bar-row"><span class="bl">累计结算</span><div class="bar-track"><div class="bar-fill" style="width:${s.total_quote?Math.min(100,s.total_settle/s.total_quote*100):0}%"></div></div><span class="bv">¥${fmt0(s.total_settle)}</span></div>
    </div>`;
  $('#exCsv').addEventListener('click', () => authedDownload('/export/csv', 'greenfun_customers.csv'));
  $('#exJson').addEventListener('click', () => authedDownload('/export/json', 'greenfun_backup.json'));
}
async function authedDownload(path, filename) {
  const r = await fetch(API + path, { headers: { 'Authorization': 'Bearer ' + state.token } });
  const blob = await r.blob();
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); URL.revokeObjectURL(a.href);
}

// ---------------- 价格库（管理员/店长） ----------------
async function renderPrices() {
  state.prices = await api('GET', '/prices');
  state.categories = await api('GET', '/prices/categories');
  state.settings = await api('GET', '/settings');
  const cats = state.categories;
  const canEdit = can('price');
  const app = $('#app');
  app.innerHTML = `
    <div class="toolbar">
      <b style="color:var(--green-900)">报价价格库（${state.prices.length} 项）</b>
      <div class="spacer"></div>
      ${canEdit ? `
        <button class="btn sm ghost" id="prBackQuote">← 返回报价台</button>
        <button class="btn sm ghost" id="prTpl">⬇ 下载导入模板</button>
        <label class="btn sm ghost file-btn" style="cursor:pointer">⬆ 批量上传价格表<input type="file" id="prFile" accept=".csv,.txt,.xlsx,.xlsm" hidden></label>
        <button class="btn sm" id="prNew">+ 新增价格项</button>` : '<span class="hint" style="padding:6px 10px">只读：当前账号未开启「价格库管理」授权</span>'}
    </div>
    <div class="section" style="padding:14px 20px">
      <div style="font-weight:600;color:var(--green-800);margin-bottom:8px">📥 批量上传价格表 · 后台维护</div>
      <div class="hint" style="margin:0">支持 <b>CSV / TXT / Excel(.xlsx)</b>。表头列：<code>类别,名称,规格,单位,成本价,参考售价,备注</code>（可只填名称 + 参考售价）。重复项按「类别+名称+规格」自动<b>更新</b>已有价格，不会重复新增；调价后重新上传同一张表即可。建议先「⬇ 下载导入模板」。</div>
      <div id="prImportResult" style="margin-top:8px">${state._priceImportResult || ''}</div>
    </div>
    <div class="section q-params" style="max-width:640px">
      <h3>公式参数（影响自动报价）</h3>
      <div class="pfield"><label>设计费 元/㎡</label><input type="number" id="sPerSqm" value="${esc(state.settings.design_fee_per_sqm)}"></div>
      <div class="pfield"><label>设计费保底(元)</label><input type="number" id="sMin" value="${esc(state.settings.design_fee_min)}"></div>
      <div class="pfield"><label>运输安装费率</label><input type="number" step="0.01" id="sTrans" value="${esc(state.settings.transport_rate)}"><span class="unit">(0.08=8%)</span></div>
      <div class="pfield"><label>项目管理费率</label><input type="number" step="0.01" id="sMgmt" value="${esc(state.settings.mgmt_rate)}"><span class="unit">(0.06=6%)</span></div>
      <div class="pfield"><label>税率</label><input type="number" step="0.01" id="sTax" value="${esc(state.settings.tax_rate)}"><span class="unit">(0.03=3%)</span></div>
      <button class="btn sm" id="saveSettings" style="margin-top:8px">保存公式参数</button>
    </div>
    <table class="price-table">
      <thead><tr><th>类别</th><th>名称</th><th>规格</th><th>单位</th><th>成本价(元)</th><th>参考售价(元)</th><th>操作</th></tr></thead>
      <tbody>
        ${state.prices.map(p=>`<tr data-pid="${p.id}">
          <td>${esc(p.category)}</td><td><b>${esc(p.name)}</b></td><td>${esc(p.spec||'')}</td>
          <td>${esc(p.unit||'')}</td><td>¥${fmt(p.cost_price)}</td><td>¥${fmt(p.unit_price)}</td>
          <td>${canEdit ? '<button class="btn sm ghost" data-edit="' + p.id + '">编辑</button> <button class="btn sm ghost" data-delp="' + p.id + '">删除</button>' : '—'}</td>
        </tr>`).join('')}
      </tbody>
    </table>`;
  if (canEdit) {
    $('#prNew').addEventListener('click', () => editPrice(null, cats));
    $('#prBackQuote').addEventListener('click', () => switchView('quote'));
    $('#prTpl').addEventListener('click', downloadPriceTemplate);
    $('#prFile').addEventListener('change', importPriceFile);
  }
  $('#saveSettings').addEventListener('click', async () => {
    await api('PUT', '/settings', {
      design_fee_per_sqm: $('#sPerSqm').value, design_fee_min: $('#sMin').value,
      transport_rate: $('#sTrans').value, mgmt_rate: $('#sMgmt').value, tax_rate: $('#sTax').value
    });
    state.settings = null; toast('公式参数已保存');
  });
  $$('[data-edit]').forEach(b => b.addEventListener('click', () => editPrice(state.prices.find(p=>p.id==b.dataset.edit), cats)));
  $$('[data-delp]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('确认删除该价格项？')) return;
    await api('DELETE', '/prices/' + b.dataset.delp); state.prices = []; toast('已删除'); renderPrices();
  }));
}

// 下载 CSV 导入模板（带 BOM，Excel 直接打开不乱码）
function downloadPriceTemplate() {
  const csv = '\ufeff' + [
    '类别,名称,规格,单位,成本价,参考售价,备注',
    '植物-乔木,造型黑松,H1.5m,株,1200,1800,',
    '植物-花灌木,绣球,2加仑,盆,35,68,',
    '资材-防腐木,防腐木地板,,㎡,180,260,',
    '园艺资材,营养种植土,,袋,18,35,'
  ].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = '价格库导入模板.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast('模板已下载，填好后用「⬆ 批量上传价格表」上传');
}

// 上传价格表 → 后端解析 CSV/TXT/XLSX 并 upsert
async function importPriceFile(e) {
  const input = e.target;
  const f = input.files && input.files[0];
  if (!f) return;
  const ext = (f.name.split('.').pop() || '').toLowerCase();
  if (!['csv', 'txt', 'xlsx', 'xlsm'].includes(ext)) {
    toast('请选择 CSV / TXT / Excel(.xlsx) 文件');
    input.value = '';
    return;
  }
  toast('正在导入 ' + f.name + ' ...');
  try {
    const b64 = await readFileAsDataURL(f);
    const r = await api('POST', '/prices/import', { filename: f.name, data: b64 });
    if (r.error) {
      state._priceImportResult = `<div class="hint" style="background:#fff0f0;color:#a33">❌ 导入失败：${esc(r.error)}</div>`;
      toast('导入失败：' + r.error);
    } else {
      state._priceImportResult = `<div class="hint" style="background:#eef7ea;color:var(--green-800)">✅ 导入完成：<b>新增 ${r.added} 项</b> · <b>更新 ${r.updated} 项</b> · 跳过空行 ${r.skipped} 项（共读取 ${r.total} 行）。报价台价格已同步刷新。</div>`;
      // 报价台缓存的是旧价格，清空后下次进入会重新拉
      state.prices = []; state.categories = [];
      toast(`导入完成：新增 ${r.added} / 更新 ${r.updated}`);
    }
    renderPrices();
  } catch (err) {
    toast('导入失败：' + (err && err.message ? err.message : String(err)));
  } finally {
    input.value = '';  // 允许重复上传同一文件
  }
}

function editPrice(p, cats) {
  const isNew = !p; p = p || { category: cats[0]||'植物-乔木', name:'', spec:'', unit:'株', unit_price:0 };
  openDrawer();
  $('#drawerPanel').innerHTML = `
    <div class="dp-head"><h2>${isNew?'新增':'编辑'}价格项</h2><button class="close" id="dClose">×</button></div>
    <div class="dp-body"><div class="section"><div class="grid">
      <div class="field"><label>类别</label><input id="epCat" list="catList" value="${esc(p.category)}"><datalist id="catList">${cats.map(c=>`<option value="${esc(c)}">`).join('')}</datalist></div>
      <div class="field"><label>名称 *</label><input id="epName" value="${esc(p.name)}"></div>
      <div class="field"><label>规格</label><input id="epSpec" value="${esc(p.spec||'')}"></div>
      <div class="field"><label>单位</label><input id="epUnit" value="${esc(p.unit||'')}"></div>
      <div class="field"><label>成本价(元) *</label><input id="epCost" type="number" value="${esc(p.cost_price)}"></div>
      <div class="field"><label>参考售价(元)</label><input id="epPrice" type="number" value="${esc(p.unit_price)}"></div>
    </div><div style="margin-top:14px"><button class="btn" id="epSave">保存</button></div></div></div>`;
  $('#dClose').addEventListener('click', closeDrawer);
  $('#epSave').addEventListener('click', async () => {
    const body = { category: $('#epCat').value, name: $('#epName').value.trim(), spec: $('#epSpec').value, unit: $('#epUnit').value, cost_price: num($('#epCost').value), unit_price: num($('#epPrice').value) };
    if (!body.name) return toast('请填写名称');
    if (isNew) await api('POST', '/prices', body); else await api('PUT', '/prices/'+p.id, body);
    state.prices = []; state.categories = []; closeDrawer(); toast('已保存'); renderPrices();
  });
}

// ---------------- 员工账号（管理员） ----------------
const PERM_LABEL_SHORT = { sales_create:'登记', sales_edit:'改单', sales_delete:'删单', upload:'上传图', customer:'客户', quote:'报价', scheme:'方案', price:'价格库', case:'案例', site:'站点', export:'导出' };
async function renderUsers() {
  const [users, permInfo] = await Promise.all([
    api('GET', '/users'),
    api('GET', '/permissions'),
  ]);
  state._permLabels = permInfo.labels || {};
  state._roleDefaults = permInfo.role_defaults || {};
  const permCell = u => {
    const ps = (u.permissions && u.permissions.length) ? u.permissions
              : (state._roleDefaults[u.role] || []);
    if (u.role === 'admin') return '<span class="perm-tag all">全部权限</span>';
    if (!ps.length) return '<span class="perm-tag">（角色默认）</span>';
    return ps.map(p => `<span class="perm-tag">${PERM_LABEL_SHORT[p]||p}</span>`).join('');
  };
  const app = $('#app');
  app.innerHTML = `
    <style>
      .perm-group{display:flex;flex-wrap:wrap;gap:8px 14px;padding:10px 12px;border:1px solid var(--border);border-radius:8px;background:#fafcf9}
      .perm-chk{display:flex;align-items:center;gap:5px;font-size:13px;color:var(--text);cursor:pointer}
      .perm-chk input{width:15px;height:15px;accent-color:var(--green-600)}
      .perm-cell{line-height:1.9}
      .perm-tag{display:inline-block;padding:1px 7px;margin:1px 3px 1px 0;border-radius:10px;background:#eaf3e6;color:#3a6b2c;font-size:12px;white-space:nowrap}
      .perm-tag.all{background:#fbe9d0;color:#9a5b14}
    </style>
    <div class="toolbar">
      <b style="color:var(--green-900)">员工账号（${users.length}）</b>
      <div class="spacer"></div>
      <button class="btn sm" id="uCredits">💎 积分管理</button>
      <button class="btn sm" id="uNew">+ 新增账号</button>
    </div>
    <table class="price-table">
      <thead><tr><th>账号</th><th>姓名</th><th>角色</th><th>权限授权</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>
        ${users.map(u=>`<tr>
          <td><b>${esc(u.username)}</b></td><td>${esc(u.name)}</td>
          <td>${esc(ROLE_NAMES[u.role]||u.role)}</td>
          <td class="perm-cell">${permCell(u)}</td>
          <td>${u.active?'<span class="status-pill st-deal">启用</span>':'<span class="status-pill st-loss">停用</span>'}</td>
          <td><button class="btn sm ghost" data-eu='${JSON.stringify(u).replace(/'/g,"&#39;")}'>编辑·权限</button> ${u.username!==state.user.username?`<button class="btn sm ghost" data-du="${u.id}">停用</button> <button class="btn sm danger" data-pu="${u.id}" data-pn="${esc(u.name||u.username)}">删除</button>`:''}</td>
        </tr>`).join('')}
      </tbody>
    </table>
    <div class="hint" style="margin-top:12px">角色权限：<b>管理员</b>=全部；<b>店长</b>=销售+客户+报价+价格库+案例+站点+导出；<b>销售顾问</b>=登记/修改销售+上传图片+客户（已默认勾选，可单独增删）；<b>设计师</b>=销售+客户+报价+方案+案例+上传图片。<br>账号「权限授权」可在编辑时单独勾选，留空则自动沿用角色默认权限。</div>`;
  $('#uNew').addEventListener('click', () => editUser(null));
  $('#uCredits').addEventListener('click', () => switchView('credits'));
  $$('[data-eu]').forEach(b => b.addEventListener('click', () => editUser(JSON.parse(b.dataset.eu))));
  $$('[data-du]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('确认停用该账号？')) return;
    const r = await api('DELETE', '/users/' + b.dataset.du);
    if (r.error) return toast(r.error);
    toast('已停用'); renderUsers();
  }));
  // 彻底删除账号（仅管理员可见；不可恢复）
  $$('[data-pu]').forEach(b => b.addEventListener('click', async () => {
    const nm = b.dataset.pn || '';
    if (!confirm(`彻底删除账号「${nm}」？\n\n· 删除后无法恢复，该账号会立即退出登录\n· 历史销售、客户等记录会保留（操作人姓名不变）\n\n如果只是想暂时禁止登录，请改用「停用」。`)) return;
    const r = await api('DELETE', '/users/' + b.dataset.pu + '/purge');
    if (r.error) return toast(r.error);
    toast('已删除'); renderUsers();
  }));
}
function editUser(u) {
  const isNew = !u; u = u || { username:'', name:'', role:'sales', active:1 };
  openDrawer();
  $('#drawerPanel').innerHTML = `
    <div class="dp-head"><h2>${isNew?'新增':'编辑'}账号</h2><button class="close" id="dClose">×</button></div>
    <div class="dp-body"><div class="section"><div class="grid">
      <div class="field"><label>账号 *</label><input id="euUser" value="${esc(u.username)}" ${isNew?'':'disabled'}></div>
      <div class="field"><label>姓名</label><input id="euName" value="${esc(u.name)}"></div>
      <div class="field"><label>角色</label><select id="euRole">${Object.entries(ROLE_NAMES).map(([k,v])=>`<option value="${k}" ${u.role===k?'selected':''}>${v}</option>`).join('')}</select></div>
      ${isNew?'':`<div class="field"><label>状态</label><select id="euActive"><option value="1" ${u.active?'selected':''}>启用</option><option value="0" ${!u.active?'selected':''}>停用</option></select></div>`}
      <div class="field full"><label>${isNew?'初始密码 *':'重置密码（留空则不改）'}</label><input id="euPw" type="text" placeholder="${isNew?'必填':'留空不修改'}"></div>
      <div class="field full"><label>权限授权 <span class="hint" style="font-weight:400">（不勾选则自动沿用「${esc(ROLE_NAMES[u.role]||u.role)}」角色的默认权限）</span></label>
        <div id="euPerms" class="perm-group">${userPermChecks(u)}</div>
      </div>
    </div><div style="margin-top:14px"><button class="btn" id="euSave">保存</button></div></div></div>`;
  $('#dClose').addEventListener('click', closeDrawer);
  // 切换角色时，按该角色默认权限重填勾选
  $('#euRole').addEventListener('change', e => {
    const def = state._roleDefaults[e.target.value] || [];
    $('#euPerms').innerHTML = permChecksHtml(def);
  });
  $('#euSave').addEventListener('click', async () => {
    const body = { name: $('#euName').value, role: $('#euRole').value };
    if ($('#euPw').value) body.password = $('#euPw').value;
    // 收集勾选的权限；若与角色默认完全一致则不传（回落角色默认），否则显式存
    const checked = Array.from(document.querySelectorAll('#euPerms input[type=checkbox]:checked')).map(c => c.value);
    const def = state._roleDefaults[body.role] || [];
    const sameAsDefault = checked.length === def.length && def.every(k => checked.includes(k));
    if (!sameAsDefault) body.permissions = checked;
    if (isNew) {
      body.username = $('#euUser').value.trim();
      if (!body.username || !body.password) return toast('账号和初始密码必填');
      const r = await api('POST', '/users', body);
      if (r.error) return toast(r.error);
    } else {
      body.active = +$('#euActive').value;
      const r = await api('PUT', '/users/'+u.id, body);
      if (r.error) return toast(r.error);
    }
    closeDrawer(); toast('已保存'); renderUsers();
  });
}

// 账号权限勾选框：依据「账号现有 permissions（无则用角色默认）」预填
function userPermChecks(u) {
  const init = (u.permissions && u.permissions.length) ? u.permissions : (state._roleDefaults[u.role] || []);
  return permChecksHtml(init);
}
function permChecksHtml(init) {
  const set = new Set(init || []);
  const labels = state._permLabels || {};
  return Object.keys(labels).map(k =>
    `<label class="perm-chk"><input type="checkbox" value="${esc(k)}" ${set.has(k)?'checked':''}> ${esc(labels[k])}</label>`
  ).join('');
}

// ---------------- 系统设置（管理员） ----------------
async function renderSettings() {
  if (!state.settings) state.settings = await api('GET', '/settings');
  const s = state.settings;
  let pmEdit = [];
  try { pmEdit = JSON.parse(s.payment_methods || '[]'); } catch { pmEdit = []; }
  const renderPm = () => pmEdit.map((p, i) => `
    <div class="pm-row">
      <input class="pm-label" data-i="${i}" value="${esc(p.label)}" placeholder="名称如 3-4-3">
      <input class="pm-note" data-i="${i}" value="${esc(p.note||'')}" placeholder="说明如 定金30%｜中期40%｜尾款30%">
      <button class="btn sm ghost" data-pmdel="${i}">×</button>
    </div>`).join('') || '<div class="empty">暂无付款方式，点击下方添加</div>';

  const app = $('#app');
  app.innerHTML = `
    <div class="toolbar"><b style="color:var(--green-900)">系统设置</b></div>
    <div class="section" style="margin:12px 0 16px">
      <h3 style="margin-bottom:10px">快捷入口</h3>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn sm" id="setCases">🖼 案例管理</button>
        <button class="btn sm" id="setSite">🎨 站点装修</button>
        <button class="btn sm" id="setPrices">💰 价格库</button>
      </div>
    </div>
    <div class="settings-grid">
      <div class="section">
        <h3>① 利润率档位</h3>
        <div class="hint">勾选/输入所需毛利率档位，逗号分隔；报价台将显示这些档位 + 自定义输入。</div>
        <div class="pfield"><label>档位(%)</label><input id="sMarginTiers" class="wfull" value="${esc(s.margin_tiers)}" placeholder="20,25,30,40,50"></div>
        <div class="pfield"><label>默认毛利率(%)</label><input id="sDefMargin" type="number" value="${esc(s.default_margin)}" min="0" max="95"></div>
      </div>
      <div class="section">
        <h3>② 付款方式</h3>
        <div class="hint">可增删改；报价单打印将显示所选付款方式的名称与说明。</div>
        <div id="pmList">${renderPm()}</div>
        <button class="btn sm ghost" id="pmAdd" style="margin-top:8px">＋ 添加付款方式</button>
      </div>
      <div class="section">
        <h3>③ 报价单打印样式</h3>
        <div class="pfield"><label>公司名称</label><input id="pCompany" class="wfull" value="${esc(s.print_company)}"></div>
        <div class="pfield"><label>标语/副标题</label><input id="pSlogan" class="wfull" value="${esc(s.print_slogan)}"></div>
        <div class="pfield"><label>标题</label><input id="pTitle" class="wfull" value="${esc(s.print_title)}"></div>
        <div class="pfield"><label>主色</label><input id="pColor" type="color" value="${esc(s.print_color||'#2e7d4f')}"></div>
        <div class="pfield"><label>页脚</label><input id="pFooter" class="wfull" value="${esc(s.print_footer)}"></div>
        <div class="pfield"><label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="pShowCost" ${s.print_show_cost==='1'?'checked':''}> 内部明细显示成本价/毛利率（给客户打印版始终隐藏）</label></div>
        <div class="pfield"><label>备注说明</label><textarea id="pNote" class="wfull" rows="3" placeholder="报价有效期、不含项等">${esc(s.print_note)}</textarea></div>
      </div>
      <div class="section">
        <h3>④ 生图模型 API 接口</h3>
        <div class="hint">管理员统一配置后，员工无需再填 Key 即可生图。</div>
        <div class="pfield"><label>接口类型</label><select id="gProvider" class="wfull">
          <option value="pollinations" ${s.img_gen_provider === 'pollinations' ? 'selected' : ''}>Pollinations（免费 · 免 Key）</option>
          <option value="openai" ${s.img_gen_provider === 'openai' ? 'selected' : ''}>OpenAI 兼容 API（豆包 / 硅基流动 / 智谱等）</option>
        </select></div>
        <div id="gOpenaiBox" style="display:${s.img_gen_provider === 'openai' ? 'block' : 'none'}">
          <div class="pfield"><label>API Key</label><input id="gKey" class="wfull" type="password" value="${esc(s.img_gen_api_key || '')}" placeholder="从模型服务商控制台获取"></div>
          <div class="pfield"><label>Base URL</label><input id="gBase" class="wfull" value="${esc(s.img_gen_base_url || '')}" placeholder="如 https://api.siliconflow.cn/v1 或 https://generativelanguage.googleapis.com/v1beta/openai（Gemini）"></div>
          <div class="pfield"><label>模型名</label><input id="gModel" class="wfull" value="${esc(s.img_gen_model || '')}" placeholder="如 gpt-image-1 / doubao-seedream-5-0-260128 / gemini-2.5-flash-image"></div>
        </div>
        <div class="pfield" style="margin-top:10px"><button class="btn sm ghost" id="gClearCache">🗑 清除 API 缓存并重置</button></div>
        <div class="pfield" style="margin-top:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button class="btn sm" id="gTestImg">🔌 测试生图连接</button>
          <span id="gTestImgStatus" class="hint" style="margin:0"></span>
        </div>
        <div class="hint" style="margin-top:6px">点「测试生图连接」可向所选引擎发一张测试小图，验证服务器能否连通（国内服务器建议用豆包 Seedream，Pollinations / Google 常被墙连不通）。</div>
      </div>

      <div class="section">
        <h3>⑤ 生图积分扣费</h3>
        <div class="hint">1 积分 = 1 分；管理员给员工充值后，员工生图时自动扣减。免费模型扣 0 分。关闭积分扣费后系统仅记录流水，不实际扣除。</div>
        <div class="pfield"><label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="gCreditsEnabled" ${s.credits_enabled!=='0'?'checked':''}> 启用积分扣费</label></div>
        <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(140px,1fr))">
          <div class="pfield"><label>Pollinations 单价</label><input id="gCreditPollinations" type="number" min="0" value="${esc(s.img_credit_pollinations || '0')}"></div>
          <div class="pfield"><label>Hugging Face 单价</label><input id="gCreditHf" type="number" min="0" value="${esc(s.img_credit_hf || '0')}"></div>
          <div class="pfield"><label>硅基流动单价</label><input id="gCreditSiliconflow" type="number" min="0" value="${esc(s.img_credit_siliconflow || '3')}"></div>
          <div class="pfield"><label>豆包单价</label><input id="gCreditDoubao" type="number" min="0" value="${esc(s.img_credit_doubao || '5')}"></div>
          <div class="pfield"><label>OpenAI 单价</label><input id="gCreditOpenai" type="number" min="0" value="${esc(s.img_credit_openai || '10')}"></div>
          <div class="pfield"><label>默认单价</label><input id="gCreditDefault" type="number" min="0" value="${esc(s.img_credit_default || '5')}"></div>
        </div>
      </div>
    </div>
    <div style="margin:14px 0 40px"><button class="btn" id="sSave">💾 保存系统设置</button></div>`;

  // 付款方式交互
  const refreshPm = () => { $('#pmList').innerHTML = renderPm(); bindPm(); };
  const bindPm = () => {
    $$('#pmList .pm-label, #pmList .pm-note').forEach(el => el.addEventListener('input', e => {
      const key = e.target.classList.contains('pm-label') ? 'label' : 'note';
      pmEdit[+e.target.dataset.i][key] = e.target.value;
    }));
    $$('#pmList [data-pmdel]').forEach(b => b.addEventListener('click', () => { pmEdit.splice(+b.dataset.pmdel, 1); refreshPm(); }));
  };
  bindPm();
  $('#pmAdd').addEventListener('click', () => { pmEdit.push({ label: '', note: '' }); refreshPm(); });

  // 接口类型切换显示/隐藏 OpenAI 兼容配置
  const toggleOpenaiBox = () => {
    const box = $('#gOpenaiBox');
    if (!box) return;
    box.style.display = $('#gProvider').value === 'openai' ? 'block' : 'none';
  };
  $('#gProvider').addEventListener('change', toggleOpenaiBox);
  toggleOpenaiBox();

  // 系统设置：快捷入口
  $('#setCases').addEventListener('click', () => switchView('cases'));
  $('#setSite').addEventListener('click', () => switchView('site'));
  $('#setPrices').addEventListener('click', () => switchView('prices'));

  // 清除 API 缓存并重置
  $('#gClearCache').addEventListener('click', async () => {
    if (!confirm('确定清除所有生图 API 配置并恢复默认吗？\n这会清空已保存的 Key、模型、Base URL 等。')) return;
    await api('PUT', '/settings', {
      img_gen_provider: 'pollinations',
      img_gen_api_key: '',
      img_gen_model: '',
      img_gen_base_url: '',
      img_gen_size: '',
      img_gen_quality: '',
      img_gen_watermark: '0',
      img_analysis_model: '',
    });
    state.settings = null;
    toast('API 缓存已清除，页面将刷新');
    setTimeout(() => location.reload(), 800);
  });

  // 测试生图连接：用当前系统设置向引擎发一张测试小图，验证服务器连通性
  const gTestImg = $('#gTestImg');
  if (gTestImg) gTestImg.addEventListener('click', async () => {
    const st = $('#gTestImgStatus');
    gTestImg.disabled = true; gTestImg.textContent = '测试中…';
    if (st) { st.textContent = '正在向所选引擎发送测试小图…'; st.style.color = ''; }
    try {
      const r = await api('POST', '/settings/test-image-gen', {
        provider: $('#gProvider').value,
        model: $('#gModel').value,
        base_url: $('#gBase').value,
      });
      if (r.error) throw new Error(r.error);
      if (st) {
        st.textContent = `✅ 连通成功：${r.provider} / ${r.model}，用时 ${r.latency_ms}ms，返回 ${r.count} 张`;
        st.style.color = '#1a7f37';
      }
    } catch (err) {
      if (st) { st.textContent = '❌ ' + err.message; st.style.color = '#c0392b'; }
    } finally {
      gTestImg.disabled = false; gTestImg.textContent = '🔌 测试生图连接';
    }
  });

  $('#sSave').addEventListener('click', async () => {
    const body = {
      margin_tiers: $('#sMarginTiers').value,
      default_margin: $('#sDefMargin').value,
      payment_methods: JSON.stringify(pmEdit.filter(p => p.label)),
      print_company: $('#pCompany').value,
      print_slogan: $('#pSlogan').value,
      print_title: $('#pTitle').value,
      print_color: $('#pColor').value,
      print_footer: $('#pFooter').value,
      print_show_cost: $('#pShowCost').checked ? '1' : '0',
      print_note: $('#pNote').value,
      img_gen_provider: $('#gProvider').value,
      img_gen_api_key: $('#gKey').value,
      img_gen_model: $('#gModel').value,
      img_gen_base_url: $('#gBase').value,
      img_gen_size: '',
      img_gen_quality: '',
      img_gen_watermark: '0',
      img_analysis_model: '',
      credits_enabled: $('#gCreditsEnabled').checked ? '1' : '0',
      img_credit_pollinations: $('#gCreditPollinations').value,
      img_credit_hf: $('#gCreditHf').value,
      img_credit_siliconflow: $('#gCreditSiliconflow').value,
      img_credit_doubao: $('#gCreditDoubao').value,
      img_credit_openai: $('#gCreditOpenai').value,
      img_credit_default: $('#gCreditDefault').value,
    };
    await api('PUT', '/settings', body);
    state.settings = null;
    toast('系统设置已保存');
  });
}

// ---------------- 方案设计 ----------------
async function renderScheme() {
  const list = await api('GET', '/schemes');
  const app = $('#app');
  app.innerHTML = `
    <div class="toolbar">
      <h3 style="font-family:var(--font-serif);font-size:18px;color:var(--green-900)">方案设计</h3>
      <span class="spacer"></span>
      <button class="btn sm" id="scNew">+ 新建方案</button>
    </div>
    <table class="price-table">
      <thead><tr><th>客户</th><th>项目</th><th>空间</th><th>状态</th><th>关联报价单</th><th>创建时间</th><th></th></tr></thead>
      <tbody>
        ${list.length ? list.map(s => `
          <tr data-id="${s.id}">
            <td><b>${esc(s.customer || '未命名')}</b></td>
            <td>${esc(s.project_name || '—')}</td>
            <td>${esc(s.room_type || '—')}</td>
            <td><span class="status-pill ${s.status === '已转报价' || s.status === '已确认' ? 'st-deal' : 'st-lead'}">${esc(s.status || '草稿')}</span></td>
            <td>${s.quote_id ? ('已生成 #' + s.quote_id) : '—'}</td>
            <td>${esc((s.created_at || '').slice(0, 10))}</td>
            <td><button class="btn sm ghost" data-open="${s.id}">打开</button></td>
          </tr>`).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:40px">还没有方案，点右上角「+ 新建方案」</td></tr>'}
      </tbody>
    </table>`;
  $('#scNew').addEventListener('click', () => openSchemeEditor(null));
  $$('[data-open]').forEach(b => b.addEventListener('click', async () => {
    const d = await api('GET', '/schemes/' + b.dataset.open);
    if (d.error) return toast('方案不存在');
    openSchemeEditor(d);
  }));
}

function openSchemeEditor(raw) {
  const s = raw || {};
  const gen = (typeof s.gen_config === 'object' && s.gen_config) ? s.gen_config : {};
  state.scheme = {
    id: s.id || null,
    customer_id: s.customer_id || null,
    customer: s.customer || '',
    project_name: s.project_name || '',
    room_type: s.room_type || '',
    requirements: s.requirements || '',
    concept: s.concept || '',
    photos: Array.isArray(s.photos) ? s.photos.slice() : [],
    images: Array.isArray(s.images) ? s.images.slice() : [],
    items: Array.isArray(s.items) ? s.items.slice() : [],
    status: s.status || '草稿',
    quote_id: s.quote_id || null,
    gen_config: {
      model_id: gen.model_id || '',
      aspect: gen.aspect || 'auto',
      quality: gen.quality || 'sd',
      n: gen.n || 1,
      // 反解析真实配置
      provider: gen.provider || '',
      model: gen.model || '',
      base_url: gen.base_url || '',
      size: gen.size || '',
    }
  };
  openDrawer();
  renderSchemeEditor();
}

function renderSchemeEditor() {
  const s = state.scheme;
  const panel = $('#drawerPanel');
  panel.innerHTML = `
    <div class="dp-head">
      <h2>${s.id ? '编辑方案 #' + s.id : '新建方案'}</h2>
      <button class="close" id="dClose">×</button>
    </div>
    <div class="dp-body scheme-editor">
      <div class="section">
        <h3>① 基本信息</h3>
        <div class="grid">
          <div class="field"><label>关联客户</label><select id="scCustomer">
            <option value="">— 不关联 —</option>
            ${state.customers.map(c => `<option value="${c.id}" ${s.customer_id == c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select></div>
          <div class="field"><label>客户名称 *</label><input id="scCustomerName" value="${esc(s.customer)}" placeholder="如 王女士"></div>
          <div class="field"><label>项目名称 *</label><input id="scProject" value="${esc(s.project_name)}" placeholder="如 锦绣园7栋阳台"></div>
          <div class="field"><label>空间类型</label><input id="scRoom" value="${esc(s.room_type)}" placeholder="如 南向阳台"></div>
          <div class="field"><label>状态</label><select id="scStatus">${['草稿', '待确认', '已确认', '已转报价'].map(o => `<option ${s.status === o ? 'selected' : ''}>${o}</option>`).join('')}</select></div>
        </div>
      </div>

      <div class="section">
        <h3>② 现场照片</h3>
        <div class="hint">上传项目现场照片，用于方案排版与给客户展示。</div>
        <label class="btn sm ghost file-btn">⬆ 上传照片<input type="file" id="scPhoto" accept="image/*" multiple hidden></label>
        <div class="scheme-thumbs" id="scPhotoThumbs">${schemeThumbs(s.photos)}</div>
      </div>

      <div class="section">
        <h3>③ AI 生成效果图</h3>
        <div class="hint">选择模型、画面比例与画质后直接生成。国内服务器建议选「豆包 Seedream（火山方舟）」——国内直连可达，只需在系统设置填写火山方舟 API Key；默认「Pollinations」在国内常被墙连不通。也可点「用方案信息生成提示词」一键填好描述。</div>
        <textarea id="scPrompt" class="scheme-prompt" placeholder="描述你想要的阳台花园效果，例如：现代简约南向阳台，琴叶榕为主景，垂吊绿植层次，暖木色花箱，自然采光">${esc(s.requirements)}</textarea>
        <div class="q-paste-actions" style="margin-top:6px">
          <button class="btn sm ghost" id="scAutoPrompt">📝 用方案信息生成提示词</button>
          <span class="hint" style="margin:0">自动根据房间类型、客户需求拼出专业提示词，生成前可再微调</span>
        </div>
        <div class="check-row" style="margin:10px 0">
          <label><input type="checkbox" id="scRefPhoto" ${s.photos.length ? 'checked' : ''} ${s.photos.length ? '' : 'disabled'}> 以现场照片为参考图（图生图 / 垫图）</label>
        </div>
        <div class="hint">勾选后，系统将自动把第一张现场照片作为垫图传给生图模型，让 AI 在真实场景基础上生成改造效果图。</div>

        <div class="gen-control-bar">
          <div class="gen-field">
            <label>生图模型</label>
            <select id="scModel" class="wfull">${(() => { const mp = findImgModelPreset(s.gen_config); return IMG_MODELS.map(m => `<option value="${m.id}" ${mp.id === m.id ? 'selected' : ''}>${m.name}</option>`).join(''); })()}</select>
            <div class="gen-field-hint" id="scModelHint"></div>
          </div>
          <div class="gen-field">
            <label>画面比例</label>
            <select id="scAspect" class="wfull">${ASPECT_RATIOS.map(a => `<option value="${a.id}" ${s.gen_config.aspect === a.id ? 'selected' : ''}>${a.label}</option>`).join('')}</select>
          </div>
          <div class="gen-field">
            <label>画质</label>
            <select id="scQuality" class="wfull">${Object.entries(QUALITY_LABELS).map(([k, v]) => `<option value="${k}" ${s.gen_config.quality === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
          </div>
          <div class="gen-field" id="scCustomField" style="display:none">
            <label>自定义尺寸 (W × H 像素 · 不限制)</label>
            <div class="gen-custom-size">
              <input id="scCw" type="number" min="64" max="16384" step="64" value="4096" aria-label="宽">
              <span>×</span>
              <input id="scCh" type="number" min="64" max="16384" step="64" value="4096" aria-label="高">
              <span class="gen-unit">px</span>
            </div>
          </div>
          <div class="gen-field">
            <label>张数</label>
            <select id="scN" class="wfull">${[1,2,3,4].map(n => `<option value="${n}" ${s.gen_config.n == n ? 'selected' : ''}>${n} 张</option>`).join('')}</select>
          </div>
        </div>
        <div id="scSizePreview" class="gen-size-preview"></div>
        <div class="q-paste-actions">
          <button class="btn" id="scGen">🎨 生成效果图</button>
          <span id="scProviderTag" class="provider-tag"></span>
          <span id="scCreditTag" class="credit-tag">本次消耗 0 积分</span>
          <span id="scBalanceTag" class="credit-tag muted">余额 0 积分</span>
        </div>
        <div class="scheme-thumbs" id="scImgThumbs">${schemeThumbs(s.images)}</div>
        <div id="scGenMsg" class="q-warn" style="display:none"></div>
      </div>

      <div class="section">
        <h3>④ 设计理念</h3>
        <div class="q-paste-actions" style="margin-bottom:8px">
          <button class="btn sm ghost" id="scAnalyzeConcept" ${s.images.length ? '' : 'disabled'}>🤖 根据效果图生成</button>
          <span class="hint" style="margin:0">基于最新一张效果图 AI 分析设计理念，可二次编辑</span>
        </div>
        <textarea id="scConcept" class="scheme-concept" placeholder="设计思路、植物选择逻辑、色彩与层次、养护要点...">${esc(s.concept)}</textarea>
      </div>

      <div class="section">
        <h3>⑤ 植物与物料清单</h3>
        <div class="q-paste-actions" style="margin-bottom:8px">
          <button class="btn sm ghost" id="scAnalyzeItems" ${s.images.length ? '' : 'disabled'}>🤖 根据效果图识别清单</button>
          <span class="hint" style="margin:0">基于最新一张效果图 AI 自动识别植物与物料，生成后仍可手动编辑</span>
        </div>
        <div id="scItems"></div>
        <button class="btn sm ghost" id="scAddItem" style="margin-top:8px">＋ 添加一行</button>
      </div>

      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
        <button class="btn" id="scSave">💾 保存方案</button>
        ${s.id ? `<button class="btn amber" id="scPrint">🖨 一键排版 / 导出 PDF</button>
        <button class="btn ghost" id="scQuote">➡ 生成报价单</button>
        <button class="btn danger" id="scDel">删除</button>` : ''}
      </div>
    </div>`;
  $('#dClose').addEventListener('click', closeDrawer);
  bindThumbRemove('photo'); bindThumbRemove('image');
  $('#scPhoto').addEventListener('change', onSchemePhoto);
  $('#scGen').addEventListener('click', genSchemeImages);
  const scAutoPrompt = $('#scAutoPrompt');
  if (scAutoPrompt) scAutoPrompt.addEventListener('click', () => {
    $('#scPrompt').value = buildSchemePrompt(state.scheme);
    toast('已根据方案信息生成提示词，可微调后点生成');
  });
  $('#scModel').addEventListener('change', onSchemeModelChange);
  $('#scAspect').addEventListener('change', updateGenSizePreview);
  $('#scQuality').addEventListener('change', onSchemeQualityChange);
  $('#scN').addEventListener('change', updateGenCreditPreview);
  $('#scN').addEventListener('input', updateGenCreditPreview);
  const acBtn = $('#scAnalyzeConcept'); if (acBtn) acBtn.addEventListener('click', () => analyzeSchemeImage('concept'));
  const aiBtn = $('#scAnalyzeItems'); if (aiBtn) aiBtn.addEventListener('click', () => analyzeSchemeImage('items'));
  $('#scAddItem').addEventListener('click', () => { state.scheme.items.push({ category: '植物-其他', name: '', spec: '', qty: 1, unit: '项', cost_price: 0 }); renderSchemeItems(); });
  onSchemeModelChange();
  // 若已保存方案用的是自定义尺寸，回填 W×H 并展开输入框
  if (s.gen_config && s.gen_config.quality === 'custom') {
    const m = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(s.gen_config.size || '');
    if (m) { const cwEl = $('#scCw'), chEl = $('#scCh'); if (cwEl) cwEl.value = m[1]; if (chEl) chEl.value = m[2]; }
    const cf = $('#scCustomField'); if (cf) cf.style.display = 'flex';
  }
  updateGenSizePreview();
  if (s.id) {
    $('#scSave').addEventListener('click', saveScheme);
    $('#scPrint').addEventListener('click', () => printScheme(s.id));
    $('#scQuote').addEventListener('click', () => schemeToQuote(s.id));
    $('#scDel').addEventListener('click', () => deleteScheme(s.id));
  } else {
    $('#scSave').addEventListener('click', saveScheme);
  }
  renderSchemeItems();
}

function schemeThumbs(arr) {
  if (!arr.length) return '<div class="empty" style="padding:14px">（暂无）</div>';
  return arr.map((u, i) => `<div class="thumb"><img src="${esc(u)}" data-full="${esc(u)}"><button class="x" data-rm="${i}">×</button></div>`).join('');
}
function bindThumbRemove(kind) {
  const arr = kind === 'photo' ? state.scheme.photos : state.scheme.images;
  const sel = kind === 'photo' ? '#scPhotoThumbs' : '#scImgThumbs';
  $$(sel + ' .x').forEach(b => b.addEventListener('click', () => { arr.splice(+b.dataset.rm, 1); $(sel).innerHTML = schemeThumbs(arr); bindThumbRemove(kind); }));
  $$(sel + ' img').forEach(img => img.addEventListener('click', () => openLightbox(img.dataset.full || img.src)));
}
function openLightbox(src) {
  const box = document.createElement('div');
  box.className = 'img-lightbox';
  box.innerHTML = `<img src="${esc(src)}" alt="预览">`;
  box.addEventListener('click', () => box.remove());
  document.body.appendChild(box);
}
function readFileAsDataURL(file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(new Error('文件读取失败'));
    fr.readAsDataURL(file);
  });
}
async function onSchemePhoto(e) {
  const files = [...e.target.files]; if (!files.length) return;
  for (const f of files) {
    try {
      const dataUrl = await readFileAsDataURL(f);
      const r = await api('POST', '/scheme/upload', { data: dataUrl });
      if (r.error) throw new Error(r.error);
      state.scheme.photos.push(r.url);
    } catch (err) { toast('上传失败：' + err.message); }
  }
  const sel = '#scPhotoThumbs';
  $(sel).innerHTML = schemeThumbs(state.scheme.photos);
  bindThumbRemove('photo');
  e.target.value = '';
  toast('已上传 ' + state.scheme.photos.length + ' 张照片');
}
function onSchemeModelChange() {
  const id = $('#scModel').value;
  const preset = IMG_MODELS.find(m => m.id === id) || IMG_MODELS[0];
  const hint = $('#scModelHint');
  if (hint) hint.textContent = preset.desc || '';
  const tag = $('#scProviderTag');
  if (tag) {
    if (preset.provider === 'pollinations') tag.textContent = '免费免 Key（开箱即用）';
    else if (preset.provider === 'hf') tag.textContent = '需平台配置 HF Token（管理员设置）';
    else if (preset.provider === 'openai') tag.textContent = '需平台配置 API Key（管理员设置）';
    else tag.textContent = '使用系统设置';
  }
  updateGenSizePreview();
}
function onSchemeQualityChange() {
  const quality = $('#scQuality').value;
  const customField = $('#scCustomField');
  if (customField) customField.style.display = (quality === 'custom') ? 'flex' : 'none';
  updateGenSizePreview();
}
function updateGenCreditPreview() {
  const preset = IMG_MODELS.find(m => m.id === $('#scModel').value) || IMG_MODELS[0];
  const creditTag = $('#scCreditTag');
  const balanceTag = $('#scBalanceTag');
  if (preset.id === 'custom') {
    if (creditTag) creditTag.textContent = '按系统设置计费';
  } else {
    const n = +($('#scN') ? $('#scN').value : 1) || 1;
    const cost = (preset.credit || 0) * n;
    if (creditTag) creditTag.textContent = cost === 0 ? '本次免费' : `本次消耗 ${cost} 积分`;
  }
  if (balanceTag) balanceTag.textContent = `余额 ${state.creditBalance || 0} 积分`;
}
function updateGenSizePreview() {
  const preset = IMG_MODELS.find(m => m.id === $('#scModel').value) || IMG_MODELS[0];
  const aspect = $('#scAspect').value;
  const quality = $('#scQuality').value;
  let cw, ch;
  if (quality === 'custom') { cw = +$('#scCw').value || 4096; ch = +$('#scCh').value || 4096; }
  const size = computeGenSize(preset.id, aspect, quality, state.settings ? state.settings.img_gen_size : '1024x1024', cw, ch);
  const box = $('#scSizePreview');
  if (box) box.textContent = '输出尺寸：' + size + (quality === 'custom' ? '（自定义 · 不限制）' : (aspect === 'auto' ? '（跟随系统设置）' : ''));
  updateGenCreditPreview();
}
async function genSchemeImages() {
  const prompt = $('#scPrompt').value.trim();
  if (!prompt) return toast('请先填写生图描述');
  const n = +$('#scN').value || 1;
  const modelId = $('#scModel').value;
  const preset = IMG_MODELS.find(m => m.id === modelId) || IMG_MODELS[0];
  const aspect = $('#scAspect').value;
  const quality = $('#scQuality').value;
  let cw, ch;
  if (quality === 'custom') { cw = +$('#scCw').value || 4096; ch = +$('#scCh').value || 4096; }
  const size = computeGenSize(preset.id, aspect, quality, state.settings ? state.settings.img_gen_size : '1024x1024', cw, ch);
  // 记忆本次选择（不含 Key：平台 Key 由系统设置统一提供，不落盘到方案）
  state.scheme.gen_config = {
    model_id: modelId, aspect, quality, n,
    provider: preset.provider, model: preset.model, base_url: preset.base_url,
    size
  };

  const btn = $('#scGen');
  btn.disabled = true; btn.textContent = '生成中…（约 10–120 秒）';
  const msg = $('#scGenMsg'); msg.style.display = 'none';
  try {
    const payload = { prompt, n, scheme_id: state.scheme.id || null };
    if (preset.provider) payload.provider = preset.provider;
    if (preset.model) payload.model = preset.model;
    if (preset.base_url) payload.base_url = preset.base_url;
    if (size) payload.size = size;
    // 图生图 / 垫图：用第一张现场照片
    const useRefPhoto = $('#scRefPhoto') ? $('#scRefPhoto').checked : false;
    if (useRefPhoto && state.scheme.photos.length) {
      payload.reference_image = location.origin + state.scheme.photos[0];
    }
    // OpenAI/DALL-E 支持 standard/hd；豆包文档未明确支持 quality，传非标准值可能报错
    if (quality === 'sd') payload.quality = 'standard';
    else if (quality === 'hd') payload.quality = 'hd';
    const r = await api('POST', '/scheme/generate', payload);
    if (r.error) throw new Error(r.error);
    const urls = r.urls || [];
    if (!urls.length) throw new Error('未获取到图片');
    state.scheme.images.push(...urls);
    $('#scImgThumbs').innerHTML = schemeThumbs(state.scheme.images);
    bindThumbRemove('image');
    state.creditBalance = Math.max(0, (state.creditBalance || 0) - (r.cost || 0));
    updateGenCreditPreview();
    loadCreditBalance();
    toast('已生成 ' + urls.length + ' 张效果图（' + (r.provider || '') + ' · ' + (r.size || size) + '）');
  } catch (err) {
    msg.style.display = 'block'; msg.textContent = '⚠ ' + err.message;
  } finally {
    btn.disabled = false; btn.textContent = '🎨 生成效果图';
  }
}
async function analyzeSchemeImage(task) {
  const s = state.scheme;
  if (!s.images.length) return toast('请先生成效果图');
  const imageUrl = location.origin + s.images[s.images.length - 1];
  const btn = task === 'concept' ? $('#scAnalyzeConcept') : $('#scAnalyzeItems');
  const originalText = btn.textContent;
  btn.disabled = true; btn.textContent = '分析中…';
  try {
    const r = await api('POST', '/scheme/analyze', { image_url: imageUrl, task, scheme_id: s.id });
    if (r.error) throw new Error(r.error);
    if (task === 'concept') {
      $('#scConcept').value = r.text || '';
      s.concept = r.text || '';
      toast('设计理念已生成');
    } else {
      if (r.items && r.items.length) {
        s.items.push(...r.items);
        renderSchemeItems();
        toast('已识别 ' + r.items.length + ' 项物料');
      } else {
        toast('未识别到清单，请手动添加');
      }
    }
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false; btn.textContent = originalText;
  }
}
function renderSchemeItems() {
  const box = $('#scItems');
  const items = state.scheme.items;
  if (!items.length) { box.innerHTML = '<div class="empty">暂无清单，点下方“添加一行”</div>'; return; }
  box.innerHTML = `<table class="scheme-items"><thead><tr>
    <th>类别</th><th>名称</th><th>规格</th><th>数量</th><th>单位</th><th>成本单价</th><th></th></tr></thead><tbody>
    ${items.map((it, i) => `<tr data-i="${i}">
      <td><input data-f="category" value="${esc(it.category || '植物-其他')}"></td>
      <td><input data-f="name" value="${esc(it.name || '')}"></td>
      <td><input data-f="spec" value="${esc(it.spec || '')}"></td>
      <td><input data-f="qty" type="number" value="${esc(it.qty || 1)}" style="width:62px"></td>
      <td><input data-f="unit" value="${esc(it.unit || '项')}" style="width:50px"></td>
      <td><input data-f="cost_price" type="number" value="${esc(it.cost_price || 0)}" style="width:84px"></td>
      <td><button class="q-del" data-rmi="${i}">×</button></td>
    </tr>`).join('')}
  </tbody></table>`;
  $$('#scItems [data-f]').forEach(el => el.addEventListener('input', e => {
    const i = +e.target.closest('tr').dataset.i;
    state.scheme.items[i][e.target.dataset.f] = e.target.value;
  }));
  $$('#scItems [data-rmi]').forEach(b => b.addEventListener('click', () => { state.scheme.items.splice(+b.dataset.rmi, 1); renderSchemeItems(); }));
}
async function saveScheme() {
  const s = state.scheme;
  s.customer = $('#scCustomerName').value.trim();
  s.project_name = $('#scProject').value.trim();
  s.room_type = $('#scRoom').value.trim();
  s.requirements = $('#scPrompt').value.trim();
  s.concept = $('#scConcept').value;
  s.status = $('#scStatus').value;
  const cid = $('#scCustomer').value;
  s.customer_id = cid ? +cid : null;
  if (!s.customer) return toast('请填写客户名称');
  if (!s.project_name) return toast('请填写项目名称');
  const payload = {
    customer_id: s.customer_id, customer: s.customer, project_name: s.project_name,
    room_type: s.room_type, requirements: s.requirements, concept: s.concept,
    photos: s.photos, images: s.images, items: s.items, status: s.status,
    gen_config: s.gen_config || {}
  };
  let r;
  if (s.id) r = await api('PUT', '/schemes/' + s.id, payload);
  else r = await api('POST', '/schemes', payload);
  if (r.error) return toast(r.error);
  state.scheme.id = r.id; state.scheme.quote_id = r.quote_id || null;
  toast('方案已保存 #' + r.id);
  if (!s.id) renderSchemeEditor(); // 初次保存后显示 排版/报价/删除 按钮
}
function printScheme(id) {
  window.open(`${API}/schemes/${id}/print?token=${encodeURIComponent(state.token)}`, '_blank');
}
async function schemeToQuote(id) {
  const r = await api('POST', '/schemes/' + id + '/quote', {});
  if (r.error) return toast(r.error);
  toast('已生成报价单 ' + r.quote_no);
  closeDrawer();
  await switchView('quote');
  if (state.scheme.customer_id) {
    state.quote.customerId = String(state.scheme.customer_id);
    const sel = $('#qCustomer');
    if (sel) { sel.value = String(state.scheme.customer_id); onQuoteCustomerChange(); }
  }
}
async function deleteScheme(id) {
  if (!confirm('确认删除该方案？（已生成的报价单不会同步删除）')) return;
  const r = await api('DELETE', '/schemes/' + id);
  if (r.error) return toast(r.error);
  closeDrawer(); toast('已删除'); renderScheme();
}

// ---------------- 积分管理 ----------------
async function renderCredits() {
  const [users, txs, prices] = await Promise.all([api('GET', '/users'), api('GET', '/credits/transactions'), api('GET', '/credits/prices')]);
  const app = $('#app');
  const userMap = new Map((users || []).map(u => [u.username, u]));
  app.innerHTML = `
    <div class="toolbar">
      <b style="color:var(--green-900)">积分管理</b>
      <span class="spacer"></span>
      <button class="btn sm" id="crRecharge">+ 充值积分</button>
    </div>
    <div class="section">
      <h3>当前扣费标准</h3>
      <div class="hint">积分扣费开关：${prices.enabled ? '已启用' : '已关闭'}</div>
      <table class="price-table" style="max-width:560px">
        <thead><tr><th>渠道</th><th>单张积分</th></tr></thead>
        <tbody>
          <tr><td>Pollinations（免费）</td><td>${prices.pollinations}</td></tr>
          <tr><td>Hugging Face</td><td>${prices.hf}</td></tr>
          <tr><td>硅基流动</td><td>${prices.siliconflow}</td></tr>
          <tr><td>豆包 Seedream</td><td>${prices.doubao}</td></tr>
          <tr><td>OpenAI</td><td>${prices.openai}</td></tr>
          <tr><td>默认/自定义</td><td>${prices.default}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="section">
      <h3>最近流水</h3>
      ${txs.length ? `<table class="price-table">
        <thead><tr><th>时间</th><th>账号</th><th>姓名</th><th>类型</th><th>积分变动</th><th>备注</th></tr></thead>
        <tbody>
          ${txs.map(t => `<tr>
            <td>${esc((t.created_at||'').slice(0,19))}</td>
            <td><b>${esc(t.username)}</b></td>
            <td>${esc(t.name)}</td>
            <td>${esc(t.type)}</td>
            <td style="color:${t.amount>0?'var(--green-700)':'var(--red-600)'};font-weight:600">${t.amount>0?'+':''}${t.amount}</td>
            <td>${esc(t.note||'—')}</td>
          </tr>`).join('')}
        </tbody>
      </table>` : '<div class="empty">暂无积分流水</div>'}
    </div>`;
  $('#crRecharge').addEventListener('click', () => openRechargeDialog(userMap, prices));
}

function openRechargeDialog(userMap, prices) {
  openDrawer();
  const us = [...userMap.values()];
  $('#drawerPanel').innerHTML = `
    <div class="dp-head"><h2>充值积分</h2><button class="close" id="dClose">×</button></div>
    <div class="dp-body">
      <div class="section">
        <div class="hint">正数 = 充值；负数 = 扣减。1 积分对应系统设置里的单张扣费单位。</div>
        <div class="field"><label>选择员工</label><select id="crUser" class="wfull">${us.map(u=>`<option value="${esc(u.username)}">${esc(u.name||u.username)}（${ROLE_NAMES[u.role]||u.role}）</option>`).join('')}</select></div>
        <div class="field"><label>积分数量</label><input id="crAmount" type="number" class="wfull" placeholder="如 100 或 -50"></div>
        <div class="field"><label>备注</label><input id="crNote" class="wfull" placeholder="充值说明"></div>
        <div style="margin-top:14px"><button class="btn" id="crSave">确认充值</button></div>
      </div>
    </div>`;
  $('#dClose').addEventListener('click', closeDrawer);
  $('#crSave').addEventListener('click', async () => {
    const username = $('#crUser').value;
    const amount = +$('#crAmount').value;
    const note = $('#crNote').value.trim();
    if (!amount) return toast('请填写积分数量');
    const r = await api('POST', '/credits/recharge', { username, amount, note });
    if (r.error) return toast(r.error);
    toast(`已调整 ${amount} 积分，当前余额 ${r.balance}`);
    closeDrawer(); renderCredits();
  });
}

// ---------------- 官网案例管理 ----------------
async function renderCases() {
  const cases = await api('GET', '/cases/all');
  const list = Array.isArray(cases) ? cases : [];
  const rows = list.map(c => `
    <tr>
      <td><img src="${esc(c.cover || '')}" onerror="this.style.visibility='hidden'" style="width:64px;height:44px;object-fit:cover;border-radius:6px"></td>
      <td>${esc(c.title)}</td>
      <td>${esc(c.category || '-')}</td>
      <td>${c.sort != null ? c.sort : 0}</td>
      <td><span class="status-pill ${c.status == 1 ? 'st-deal' : 'st-lead'}">${c.status == 1 ? '上架' : '下架'}</span></td>
      <td>
        <button class="btn sm ghost" data-edit="${c.id}">编辑</button>
        <button class="btn sm ghost" data-del="${c.id}">删除</button>
      </td>
    </tr>
  `).join('');
  $('#app').innerHTML = `
    <div class="toolbar">
      <h3 style="font-family:var(--font-serif);font-size:18px;color:var(--green-900)">官网案例管理</h3>
      <span class="spacer"></span>
      <button class="btn" id="newCaseBtn">+ 新建案例</button>
    </div>
    <table class="price-table">
      <thead><tr><th>封面</th><th>标题</th><th>分类</th><th>排序</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:40px">暂无案例，点击右上角新建</td></tr>'}</tbody>
    </table>`;
  $('#newCaseBtn').addEventListener('click', () => openCaseEditor(null));
  $$('#app [data-edit]').forEach(b => b.addEventListener('click', () => openCaseEditor(+b.dataset.edit)));
  $$('#app [data-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('确认删除该案例？此操作不可撤销。')) return;
    const r = await api('DELETE', '/cases/' + b.dataset.del);
    if (r.error) return toast(r.error);
    toast('已删除'); renderCases();
  }));
}

async function openCaseEditor(id) {
  let c = { title: '', category: 'commercial', summary: '', detail: '', cover: '', gallery: [], sort: 0, status: 1 };
  if (id) {
    const d = await api('GET', '/cases/' + id);
    if (d.error) return toast('案例不存在');
    c = d; if (!Array.isArray(c.gallery)) c.gallery = [];
  }
  state.caseDraft = { cover: c.cover || '', gallery: (c.gallery || []).slice() };
  openDrawer();
  $('#drawerPanel').innerHTML = `
    <div class="dp-head"><h2>${id ? '编辑案例' : '新建案例'}</h2><button class="close" id="dClose">×</button></div>
    <div class="dp-body">
      <div class="field full"><label>标题 *</label><input id="csTitle" value="${esc(c.title)}" placeholder="如：雁荡山游客中心绿植设计"></div>
      <div class="field"><label>分类</label><select id="csCat">
        ${[['commercial','商业空间'],['home','家居空间'],['event','活动案例'],['other','其他']].map(o=>`<option value="${o[0]}" ${c.category===o[0]?'selected':''}>${o[1]}</option>`).join('')}
      </select></div>
      <div class="field"><label>排序（越小越靠前）</label><input id="csSort" type="number" value="${c.sort != null ? c.sort : 0}"></div>
      <div class="field"><label>状态</label><select id="csStatus">
        <option value="1" ${c.status==1?'selected':''}>上架</option>
        <option value="0" ${c.status==0?'selected':''}>下架</option>
      </select></div>
      <div class="field full"><label>摘要（列表/卡片展示）</label><textarea id="csSummary" rows="2" placeholder="一句话简介">${esc(c.summary)}</textarea></div>
      <div class="field full"><label>详情正文（支持简单 HTML）</label><textarea id="csDetail" rows="8" placeholder="<p>项目背景...</p> 或直接写文字">${esc(c.detail)}</textarea></div>
      <div class="field full"><label>封面图</label>
        <input type="file" id="csCover" accept="image/*">
        <div id="csCoverBox" style="margin-top:8px">${c.cover ? `<img src="${esc(c.cover)}" style="max-width:200px;border-radius:8px">` : '<span style="color:var(--muted);font-size:13px">未上传</span>'}</div>
      </div>
      <div class="field full"><label>图集（可多选）</label>
        <input type="file" id="csGallery" accept="image/*" multiple>
        <div id="csGalleryBox" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">${(c.gallery||[]).map(g=>`<img src="${esc(g)}" style="width:90px;height:64px;object-fit:cover;border-radius:6px">`).join('')}</div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px">
        <button class="btn" id="csSave">保存案例</button>
        <button class="btn ghost" id="csCancel">取消</button>
      </div>
    </div>`;
  $('#dClose').addEventListener('click', closeDrawer);
  $('#csCancel').addEventListener('click', closeDrawer);
  $('#csCover').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    const url = await uploadCaseImage(f);
    if (url) { state.caseDraft.cover = url; $('#csCoverBox').innerHTML = `<img src="${esc(url)}" style="max-width:200px;border-radius:8px">`; toast('封面已上传'); }
  });
  $('#csGallery').addEventListener('change', async e => {
    const files = [...e.target.files]; if (!files.length) return;
    for (const f of files) { const url = await uploadCaseImage(f); if (url) state.caseDraft.gallery.push(url); }
    $('#csGalleryBox').innerHTML = state.caseDraft.gallery.map(g=>`<img src="${esc(g)}" style="width:90px;height:64px;object-fit:cover;border-radius:6px">`).join('');
    toast('图集已添加 ' + state.caseDraft.gallery.length + ' 张');
  });
  $('#csSave').addEventListener('click', async () => {
    const title = $('#csTitle').value.trim();
    if (!title) return toast('请填写标题');
    const body = {
      title,
      category: $('#csCat').value,
      summary: $('#csSummary').value,
      detail: $('#csDetail').value,
      cover: state.caseDraft.cover || '',
      gallery: state.caseDraft.gallery || [],
      sort: +($('#csSort').value || 0),
      status: +($('#csStatus').value || 1),
    };
    let r;
    if (id) r = await api('PUT', '/cases/' + id, body);
    else r = await api('POST', '/cases', body);
    if (r.error) return toast(r.error);
    toast('已保存'); closeDrawer(); renderCases();
  });
}

async function uploadCaseImage(file) {
  try {
    const dataUrl = await readFileAsDataURL(file);
    const r = await api('POST', '/scheme/upload', { data: dataUrl, folder: 'cases' });
    if (r.error) throw new Error(r.error);
    return r.url;
  } catch (err) { toast('上传失败：' + err.message); return null; }
}

// ===================== 站点装修（全站可自定义后台） =====================
const SITE_CSS = `
.site-tabs{display:flex;gap:8px;margin:14px 0}
.site-tab{padding:8px 16px;border:1px solid var(--hair);border-radius:20px;background:#fff;cursor:pointer;font-size:14px;color:var(--text)}
.site-tab.active{background:var(--primary-green);color:#fff;border-color:var(--primary-green)}
.site-pane{max-width:920px}
.site-sec{background:#fff;border:1px solid var(--hair);border-radius:14px;padding:16px 18px;margin-bottom:16px}
.site-sec h4{margin-bottom:10px;color:var(--green-900);font-family:var(--font-serif)}
.site-sec label{display:block;font-size:12px;color:var(--text-muted);margin:10px 0 4px}
.site-sec input,.site-sec textarea,.site-sec select{width:100%;padding:8px 10px;border:1px solid var(--hair);border-radius:8px;font-size:14px;font-family:inherit;box-sizing:border-box}
.srows{display:flex;flex-direction:column;gap:8px}
.srow{display:flex;gap:6px;align-items:center}
.srow textarea{flex:1;min-height:38px;font-family:inherit}
.srow-del{background:#fff;border:1px solid var(--hair);border-radius:6px;width:30px;height:30px;cursor:pointer;color:#c0392b;flex:0 0 auto}
.add-row{margin-top:8px}
.fgroup{border:1px dashed var(--hair);border-radius:10px;padding:10px;margin-bottom:10px}
.fitems{display:flex;flex-direction:column;gap:6px;margin-bottom:6px}
.site-ctab{padding:8px 14px;border:1px solid var(--hair);border-radius:8px;background:#fff;cursor:pointer;margin-right:6px;font-size:13px}
.site-ctab.active{background:var(--primary-green);color:#fff}
.content-list{display:flex;flex-direction:column;gap:10px}
.content-card{display:flex;gap:12px;align-items:center;background:#fff;border:1px solid var(--hair);border-radius:12px;padding:12px}
.cc-icon{font-size:26px;width:48px;text-align:center;flex:0 0 auto}
.cc-main{flex:1;min-width:0}
.cc-title{font-weight:600;color:var(--green-900)}
.cc-sum{font-size:13px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cc-meta{font-size:12px;color:var(--text-muted);margin-top:4px}
.cc-ops{display:flex;gap:6px;flex:0 0 auto}
.hint{font-size:12px;color:var(--text-muted);margin-top:8px}
`;
async function uploadSiteImage(file) {
  try {
    const dataUrl = await readFileAsDataURL(file);
    const r = await api('POST', '/upload', { data: dataUrl, folder: 'site' });
    if (r.error) throw new Error(r.error);
    return r.url;
  } catch (err) { toast('上传失败：' + err.message); return null; }
}
const SITE_TPL = {
  value: (d)=>`<div class="srow" data-row><input data-f="label" value="${esc(d.label||'')}" placeholder="小标题"><input data-f="text" value="${esc(d.text||'')}" placeholder="说明文字"><button class="srow-del" type="button" title="删除">✕</button></div>`,
  stat: (d)=>`<div class="srow" data-row><input data-f="num" value="${esc(d.num||'')}" placeholder="数字" style="width:80px"><input data-f="suffix" value="${esc(d.suffix||'')}" placeholder="后缀" style="width:50px"><input data-f="label" value="${esc(d.label||'')}" placeholder="标签"><button class="srow-del" type="button" title="删除">✕</button></div>`,
  voice: (d)=>`<div class="srow" data-row><input data-f="avatar" value="${esc(d.avatar||'')}" placeholder="头像字" style="width:60px"><input data-f="name" value="${esc(d.name||'')}" placeholder="姓名" style="width:120px"><input data-f="role" value="${esc(d.role||'')}" placeholder="身份" style="width:120px"><textarea data-f="quote" placeholder="评价内容">${esc(d.quote||'')}</textarea><button class="srow-del" type="button" title="删除">✕</button></div>`,
  timeline:(d)=>`<div class="srow" data-row><input data-f="year" value="${esc(d.year||'')}" placeholder="年份" style="width:70px"><input data-f="title" value="${esc(d.title||'')}" placeholder="标题" style="width:140px"><input data-f="desc" value="${esc(d.desc||'')}" placeholder="描述"><button class="srow-del" type="button" title="删除">✕</button></div>`,
  nav: (d)=>`<div class="srow" data-row><input data-f="label" value="${esc(d.label||'')}" placeholder="名称" style="width:120px"><input data-f="href" value="${esc(d.href||'')}" placeholder="链接如 #about" style="width:140px"><label style="display:flex;gap:4px;align-items:center;font-size:12px"><input type="checkbox" data-f="cta" ${d.cta?'checked':''}>高亮</label><button class="srow-del" type="button" title="删除">✕</button></div>`,
  flink: (d)=>`<div class="srow" data-row><input data-f="label" value="${esc(d.label||'')}" placeholder="名称" style="width:140px"><input data-f="href" value="${esc(d.href||'')}" placeholder="链接" style="width:160px"><button class="srow-del" type="button" title="删除">✕</button></div>`,
};
function rowsHtml(tpl, arr){ return (arr||[]).map(it=>SITE_TPL[tpl](it)).join(''); }
function collectRows(container){ return Array.from(container.querySelectorAll('[data-row]')).map(r=>{ const o={}; r.querySelectorAll('[data-f]').forEach(el=>{ o[el.dataset.f]= el.type==='checkbox'? el.checked : el.value; }); return o; }); }
function bindSiteRows(root){
  root.querySelectorAll('[data-add]').forEach(btn=>btn.addEventListener('click',()=>{ const c=$(btn.dataset.add); const tpl=btn.dataset.tpl; if(c&&SITE_TPL[tpl]) c.insertAdjacentHTML('beforeend', SITE_TPL[tpl]({})); }));
  root.addEventListener('click', e=>{ if(e.target.classList.contains('srow-del')){ const row=e.target.closest('[data-row]'); if(row) row.remove(); } });
}
function bindSiteImg(root, fileId, urlId){
  const f=$('#'+fileId, root); if(!f) return;
  f.addEventListener('change', async e=>{ const file=e.target.files[0]; if(!file) return; const url=await uploadSiteImage(file); if(url){ const u=$('#'+urlId, root); if(u) u.value=url; toast('已上传'); } });
}

async function renderSite(){
  if(!document.getElementById('site-style')){ const st=document.createElement('style'); st.id='site-style'; st.textContent=SITE_CSS; document.head.appendChild(st); }
  const cfg = await api('GET','/site/edit');
  if(cfg.error) return toast('加载失败：'+cfg.error);
  state.site = cfg||{};
  const s = state.site;
  $('#app').innerHTML = `
    <div class="toolbar">
      <h3 style="font-family:var(--font-serif);font-size:18px;color:var(--green-900)">站点装修 · 全站可自定义</h3>
      <span class="spacer"></span>
      <button class="btn" id="siteSaveAll">保存全部更改</button>
    </div>
    <div class="site-tabs">
      <button class="site-tab active" data-tab="copy">文案区块</button>
      <button class="site-tab" data-tab="content">内容卡片</button>
      <button class="site-tab" data-tab="appearance">外观主题</button>
    </div>
    <div id="siteBody"></div>`;
  $$('.site-tab').forEach(b=>b.addEventListener('click',()=>{ $$('.site-tab').forEach(x=>x.classList.remove('active')); b.classList.add('active'); siteRenderTab(b.dataset.tab); }));
  $('#siteSaveAll').addEventListener('click', saveSiteAll);
  siteRenderTab('copy');
}
function siteRenderTab(tab){
  const body=$('#siteBody'); if(!body) return;
  if(tab==='content'){ siteRenderContent(body); return; }
  if(tab==='appearance'){ siteRenderAppearance(body); return; }
  siteRenderCopy(body);
}
function txtLines(arrOrStr){ return Array.isArray(arrOrStr)? arrOrStr.join('\n') : (arrOrStr||''); }
function siteRenderCopy(body){
  const s=state.site||{};
  const g=(k,def)=> (s[k]!=null? s[k] : def);
  body.innerHTML = `
  <div class="site-pane">
    <div class="site-sec"><h4>首屏 Hero</h4>
      <label>小标签</label><input id="hero_kicker" value="${esc(g('hero',{}).kicker||'')}">
      <label>主标题（每行一句，换行分隔）</label><textarea id="hero_title" rows="2">${esc(txtLines(g('hero',{}).title))}</textarea>
      <label>副标题</label><textarea id="hero_desc" rows="2">${esc(g('hero',{}).desc||'')}</textarea>
      <label>主按钮文字 / 链接</label><input id="hero_cta1" value="${esc(g('hero',{}).cta1||'')}"><input id="hero_cta1_href" value="${esc(g('hero',{}).cta1_href||'')}" placeholder="链接如 #contact">
      <label>次按钮文字 / 链接</label><input id="hero_cta2" value="${esc(g('hero',{}).cta2||'')}"><input id="hero_cta2_href" value="${esc(g('hero',{}).cta2_href||'')}" placeholder="链接如 #services">
      <label>背景图（可选，留空用默认）</label>
      <div style="display:flex;gap:8px;align-items:center"><input id="hero_photo" value="${esc(g('hero',{}).photo||'')}" placeholder="图片URL" style="flex:1"><input type="file" id="hero_photo_f" accept="image/*"></div>
    </div>

    <div class="site-sec"><h4>关于我们</h4>
      <label>小标签</label><input id="about_kicker" value="${esc(g('about',{}).kicker||'')}">
      <label>标题（换行分隔）</label><textarea id="about_title" rows="2">${esc(txtLines(g('about',{}).title))}</textarea>
      <label>导语</label><textarea id="about_lead" rows="2">${esc(g('about',{}).lead||'')}</textarea>
      <label>价值点 <button class="btn sm ghost add-row" data-add="#about_values" data-tpl="value" type="button">+ 添加</button></label>
      <div id="about_values" class="srows">${rowsHtml('value',g('about',{}).values)}</div>
      <label>配图（可选）</label><div style="display:flex;gap:8px;align-items:center"><input id="about_photo" value="${esc(g('about',{}).photo||'')}" placeholder="图片URL" style="flex:1"><input type="file" id="about_photo_f" accept="image/*"></div>
      <label>卡片标题 / 副标题 / 图标</label><input id="about_chip_title" value="${esc(g('about',{}).chip_title||'')}"><input id="about_chip_sub" value="${esc(g('about',{}).chip_sub||'')}"><input id="about_chip_icon" value="${esc(g('about',{}).chip_icon||'🌿')}" style="width:60px">
    </div>

    <div class="site-sec"><h4>数据条</h4>
      <div id="stats_list" class="srows">${rowsHtml('stat',g('stats'))}</div>
      <button class="btn sm ghost add-row" data-add="#stats_list" data-tpl="stat" type="button">+ 添加数据</button>
    </div>

    <div class="site-sec"><h4>客户心声</h4>
      <div id="voices_list" class="srows">${rowsHtml('voice',g('voices'))}</div>
      <button class="btn sm ghost add-row" data-add="#voices_list" data-tpl="voice" type="button">+ 添加评价</button>
    </div>

    <div class="site-sec"><h4>创始人故事</h4>
      <label>小标签 / 标题 / 引言</label><input id="fd_kicker" value="${esc(g('founder',{}).kicker||'')}"><input id="fd_title" value="${esc(g('founder',{}).title||'')}"><input id="fd_quote" value="${esc(g('founder',{}).quote||'')}">
      <label>段落一 / 段落二</label><textarea id="fd_para1" rows="2">${esc(Array.isArray(g('founder',{}).paras)?g('founder',{}).paras[0]||'':'')}</textarea><textarea id="fd_para2" rows="2">${esc(Array.isArray(g('founder',{}).paras)?g('founder',{}).paras[1]||'':'')}</textarea>
      <label>落款</label><input id="fd_sign" value="${esc(g('founder',{}).sign||'')}">
      <label>配图（可选）</label><div style="display:flex;gap:8px;align-items:center"><input id="fd_photo" value="${esc(g('founder',{}).photo||'')}" placeholder="图片URL" style="flex:1"><input type="file" id="fd_photo_f" accept="image/*"></div>
      <label>卡片标题 / 副标题 / 图标</label><input id="fd_card_title" value="${esc(g('founder',{}).card_title||'')}"><input id="fd_card_sub" value="${esc(g('founder',{}).card_sub||'')}"><input id="fd_card_icon" value="${esc(g('founder',{}).card_icon||'🌿')}" style="width:60px">
    </div>

    <div class="site-sec"><h4>品牌历程</h4>
      <div id="timeline_list" class="srows">${rowsHtml('timeline',g('timeline'))}</div>
      <button class="btn sm ghost add-row" data-add="#timeline_list" data-tpl="timeline" type="button">+ 添加节点</button>
    </div>

    <div class="site-sec"><h4>联系方式</h4>
      <label>地址</label><input id="ct_address" value="${esc(g('contact',{}).address||'')}">
      <label>电话</label><input id="ct_phone" value="${esc(g('contact',{}).phone||'')}">
      <label>微信</label><input id="ct_wechat" value="${esc(g('contact',{}).wechat||'')}">
      <label>服务时间</label><input id="ct_hours" value="${esc(g('contact',{}).hours||'')}">
    </div>

    <div class="site-sec"><h4>页脚</h4>
      <label>简介（可含 &lt;br&gt; 换行）</label><textarea id="ft_desc" rows="2">${esc(g('footer',{}).desc||'')}</textarea>
      <label>链接分组</label>
      <div id="ft_groups">${(g('footer',{}).links||[]).map((grp,i)=>`
        <div class="fgroup">
          <input data-f="group" value="${esc(grp.group||'')}" placeholder="分组名" style="width:160px;margin-bottom:6px">
          <div class="fitems" id="ft_items_${i}">${rowsHtml('flink',grp.items||[])}</div>
          <button class="btn sm ghost add-row" data-add="#ft_items_${i}" data-tpl="flink" type="button">+ 添加链接</button>
        </div>`).join('')}</div>
      <label>版权信息</label><input id="ft_copyright" value="${esc(g('footer',{}).copyright||'')}">
    </div>

    <div class="site-sec"><h4>导航菜单</h4>
      <div id="nav_list" class="srows">${rowsHtml('nav',g('nav'))}</div>
      <button class="btn sm ghost add-row" data-add="#nav_list" data-tpl="nav" type="button">+ 添加菜单</button>
    </div>
  </div>`;
  bindSiteRows(body);
  bindSiteImg(body,'hero_photo_f','hero_photo');
  bindSiteImg(body,'about_photo_f','about_photo');
  bindSiteImg(body,'fd_photo_f','fd_photo');
}
function siteRenderAppearance(body){
  const a=state.site.appearance||{};
  body.innerHTML=`
  <div class="site-pane">
    <div class="site-sec"><h4>字体风格</h4>
      <select id="ap_font">
        ${[['serif','宋体优雅（默认）'],['sans','黑体现代'],['round','圆体亲和'],['kai','文楷雅致']].map(o=>`<option value="${o[0]}" ${a.font_preset===o[0]?'selected':''}>${o[1]}</option>`).join('')}
      </select>
      <p class="hint">切换后官网标题与正文字体整体变更（部分字体首次使用会自动加载）。</p>
    </div>
    <div class="site-sec"><h4>主题色</h4>
      <input type="color" id="ap_color" value="${esc(a.primary_color||'#2D5A27')}" style="width:60px;height:40px;vertical-align:middle">
      <input id="ap_color_hex" value="${esc(a.primary_color||'#2D5A27')}" style="width:100px">
      <div id="swatches" style="margin-top:8px">${['#2D5A27','#1f6f43','#2e7d4f','#0f6f8f','#c05621','#7a3b8f','#b03a5b','#34495e'].map(c=>`<span class="swatch" style="display:inline-block;width:26px;height:26px;background:${c};border-radius:6px;cursor:pointer;margin:0 4px" data-color="${c}"></span>`).join('')}</div>
    </div>
    <div class="site-sec"><h4>Logo</h4>
      <label>文字</label><input id="ap_logo_text" value="${esc(a.logo_text||'绿趣')}">
      <label>图标 Emoji</label><input id="ap_logo_icon" value="${esc(a.logo_icon||'🌿')}" style="width:80px">
      <label>Logo 图片URL（可选，填了则用图片替代图标）</label><div style="display:flex;gap:8px;align-items:center"><input id="ap_logo_url" value="${esc(a.logo_url||'')}" placeholder="图片URL" style="flex:1"><input type="file" id="ap_logo_url_f" accept="image/*"></div>
    </div>
    <p class="hint">修改外观后点击右上角「保存全部更改」生效；也可在「文案区块」页一并保存。</p>
  </div>`;
  const colorInput=$('#ap_color'), hexInput=$('#ap_color_hex');
  colorInput.addEventListener('input',()=>hexInput.value=colorInput.value);
  hexInput.addEventListener('change',()=>{ if(/^#[0-9a-fA-F]{6}$/.test(hexInput.value)) colorInput.value=hexInput.value; });
  $$('#swatches .swatch').forEach(sp=>sp.addEventListener('click',()=>{ colorInput.value=sp.dataset.color; hexInput.value=sp.dataset.color; }));
  const lf=$('#ap_logo_url_f'); if(lf) lf.addEventListener('change',async e=>{ const file=e.target.files[0]; if(!file) return; const url=await uploadSiteImage(file); if(url){ $('#ap_logo_url').value=url; toast('已上传'); } });
}
async function siteRenderContent(body){
  const types=[['service','服务'],['course','课程'],['partner','合作'],['team','团队'],['founder','创始人']];
  const labels={service:'服务',course:'课程',partner:'合作',team:'团队',founder:'创始人'};
  state.contentType=state.contentType||'service';
  body.innerHTML=`<div class="site-sec"><div class="ctab-row" style="margin-bottom:10px">${types.map(t=>`<button class="site-ctab ${state.contentType===t[0]?'active':''}" data-ct="${t[0]}">${t[1]}</button>`).join('')}</div><div id="contentList" class="content-list"></div></div>`;
  $$('.site-ctab').forEach(b=>b.addEventListener('click',()=>{ state.contentType=b.dataset.ct; $$('.site-ctab').forEach(x=>x.classList.remove('active')); b.classList.add('active'); loadContentList(); }));
  await loadContentList();
}
async function loadContentList(){
  const type=state.contentType||'service';
  const list=await api('GET','/contents?type='+type);
  const arr=Array.isArray(list)?list:[];
  const box=$('#contentList'); if(!box) return;
  box.innerHTML=(arr.length?arr.map(c=>`
    <div class="content-card">
      <div class="cc-icon">${esc(c.icon||'🌿')}</div>
      <div class="cc-main"><div class="cc-title">${esc(c.title)}</div><div class="cc-sum">${esc(c.summary||'')}</div><div class="cc-meta">排序 ${c.sort!=null?c.sort:0} · <span class="status-pill ${c.status==1?'st-deal':'st-lead'}">${c.status==1?'上架':'下架'}</span></div></div>
      <div class="cc-ops"><button class="btn sm ghost" data-edit="${c.id}">编辑</button><button class="btn sm ghost" data-del="${c.id}">删除</button></div>
    </div>`).join(''):'<p class="hint">该分类暂无内容</p>');
  const addBtn=document.createElement('button'); addBtn.className='btn'; addBtn.textContent='+ 新建'+( {service:'服务',course:'课程',partner:'合作',team:'团队',founder:'创始人'}[type]||'' ); addBtn.style.marginTop='12px';
  addBtn.addEventListener('click',()=>openContentEditor(null,type));
  box.appendChild(addBtn);
  box.querySelectorAll('[data-edit]').forEach(b=>b.addEventListener('click',()=>openContentEditor(+b.dataset.edit,type)));
  box.querySelectorAll('[data-del]').forEach(b=>b.addEventListener('click',async()=>{ if(!confirm('确认删除该内容？'))return; const r=await api('DELETE','/contents/'+b.dataset.del); if(r.error)return toast(r.error); toast('已删除'); loadContentList(); }));
}
async function openContentEditor(id,type){
  let c={title:'',summary:'',detail:'',cover:'',icon:'🌿',meta:'',sort:0,status:1,type:type||state.contentType||'service'};
  if(id){ const d=await api('GET','/contents/'+id); if(d.error)return toast('不存在'); c=d; }
  state.contentDraft={cover:c.cover||'',gallery:[]};
  openDrawer();
  $('#drawerPanel').innerHTML=`
    <div class="dp-head"><h2>${id?'编辑':'新建'}内容</h2><button class="close" id="dClose">×</button></div>
    <div class="dp-body">
      <div class="field"><label>类型</label><select id="ccType">
        ${[['service','服务'],['course','课程'],['partner','合作'],['team','团队'],['founder','创始人']].map(o=>`<option value="${o[0]}" ${c.type===o[0]?'selected':''}>${o[1]}</option>`).join('')}
      </select></div>
      <div class="field"><label>图标 Emoji</label><input id="ccIcon" value="${esc(c.icon||'🌿')}" style="width:80px" placeholder="🌿"></div>
      <div class="field full"><label>标题 *</label><input id="ccTitle" value="${esc(c.title)}"></div>
      <div class="field full"><label>摘要（卡片展示）</label><textarea id="ccSummary" rows="2">${esc(c.summary||'')}</textarea></div>
      <div class="field full"><label>详情（支持 HTML）</label><textarea id="ccDetail" rows="6">${esc(c.detail||'')}</textarea></div>
      <div class="field"><label>排序（越小越靠前）</label><input id="ccSort" type="number" value="${c.sort!=null?c.sort:0}"></div>
      <div class="field"><label>状态</label><select id="ccStatus"><option value="1" ${c.status==1?'selected':''}>上架</option><option value="0" ${c.status==0?'selected':''}>下架</option></select></div>
      <div class="field full"><label>附加信息（如价格/时长）</label><input id="ccMeta" value="${esc(c.meta||'')}"></div>
      <div class="field full"><label>封面图</label><div style="display:flex;gap:8px;align-items:center"><input id="ccCover" value="${esc(c.cover||'')}" placeholder="图片URL" style="flex:1"><input type="file" id="ccCoverF" accept="image/*"></div><div id="ccCoverBox" style="margin-top:6px">${c.cover?`<img src="${esc(c.cover)}" style="max-width:180px;border-radius:8px">`:''}</div></div>
      <div style="display:flex;gap:10px;margin-top:16px"><button class="btn" id="ccSave">保存</button><button class="btn ghost" id="ccCancel">取消</button></div>
    </div>`;
  $('#dClose').addEventListener('click',closeDrawer);
  $('#ccCancel').addEventListener('click',closeDrawer);
  $('#ccCoverF').addEventListener('change',async e=>{ const f=e.target.files[0]; if(!f)return; const url=await uploadSiteImage(f); if(url){ state.contentDraft.cover=url; $('#ccCover').value=url; $('#ccCoverBox').innerHTML=`<img src="${esc(url)}" style="max-width:180px;border-radius:8px">`; toast('已上传'); } });
  $('#ccSave').addEventListener('click',async()=>{
    const title=$('#ccTitle').value.trim(); if(!title)return toast('请填写标题');
    const body2={type:$('#ccType').value,title,summary:$('#ccSummary').value,detail:$('#ccDetail').value,cover:state.contentDraft.cover||'',icon:$('#ccIcon').value,meta:$('#ccMeta').value,sort:+$('#ccSort').value||0,status:+$('#ccStatus').value||1};
    let r; if(id) r=await api('PUT','/contents/'+id,body2); else r=await api('POST','/contents',body2);
    if(r.error)return toast(r.error);
    toast('已保存'); closeDrawer(); loadContentList();
  });
}
async function saveSiteAll(){
  const s=state.site||{};
  const get=v=>{const el=$('#'+v); return el?el.value:'';};
  const lines=v=>get(v).split('\n').map(x=>x.trim()).filter(Boolean);
  s.hero={kicker:get('hero_kicker'),title:lines('hero_title'),desc:get('hero_desc'),cta1:get('hero_cta1'),cta1_href:get('hero_cta1_href'),cta2:get('hero_cta2'),cta2_href:get('hero_cta2_href'),photo:get('hero_photo')};
  s.about={kicker:get('about_kicker'),title:lines('about_title'),lead:get('about_lead'),values:collectRows($('#about_values')),photo:get('about_photo'),chip_title:get('about_chip_title'),chip_sub:get('about_chip_sub'),chip_icon:get('about_chip_icon')};
  s.stats=collectRows($('#stats_list'));
  s.voices=collectRows($('#voices_list'));
  s.founder={kicker:get('fd_kicker'),title:get('fd_title'),quote:get('fd_quote'),paras:[get('fd_para1'),get('fd_para2')],sign:get('fd_sign'),photo:get('fd_photo'),card_title:get('fd_card_title'),card_sub:get('fd_card_sub'),card_icon:get('fd_card_icon')};
  s.timeline=collectRows($('#timeline_list'));
  s.contact={address:get('ct_address'),phone:get('ct_phone'),wechat:get('ct_wechat'),hours:get('ct_hours')};
  s.footer={desc:get('ft_desc'),links:Array.from($$('#ft_groups .fgroup')).map(grp=>({group:grp.querySelector('[data-f="group"]').value,items:collectRows(grp.querySelector('.fitems'))})),copyright:get('ft_copyright')};
  s.nav=collectRows($('#nav_list'));
  const ap=state.site.appearance||{};
  if($('#ap_font')){ ap.font_preset=$('#ap_font').value; ap.primary_color=$('#ap_color_hex').value||$('#ap_color').value; ap.logo_text=$('#ap_logo_text').value; ap.logo_icon=$('#ap_logo_icon').value; ap.logo_url=$('#ap_logo_url').value; }
  s.appearance=ap;
  const r=await api('PUT','/site',s);
  if(r.error) return toast('保存失败：'+r.error);
  toast('已保存，刷新官网即可生效');
}

// ==================== 门店销售记录 ====================
const SALES_CSS = `
.sales-toolbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:16px;padding:12px;background:var(--card);border-radius:var(--radius-sm);box-shadow:var(--shadow)}
.sales-toolbar input,.sales-toolbar select{padding:7px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px}
.sales-toolbar .btn-sm{padding:6px 14px;font-size:13px}
.sales-table{width:100%;border-collapse:collapse;font-size:13px}
.sales-table th{background:var(--green-50);color:var(--green-800);padding:9px 10px;text-align:left;font-weight:600;border-bottom:2px solid var(--border)}
.sales-table thead th{position:sticky;top:var(--shead-top,64px);z-index:6;background:var(--green-50);box-shadow:inset 0 -2px 0 var(--border),0 3px 8px rgba(15,41,24,.07)}
.sales-table td{padding:8px 10px;border-bottom:1px solid var(--hair);vertical-align:middle}
.sales-table tr:hover{background:var(--cream)}
.sales-date-group td{background:#f0f7f2;font-weight:700;color:var(--green-800);font-size:14px;cursor:pointer;user-select:none;transition:background .15s}
.sales-date-group:hover td{background:#e4eee0}
.sales-date-group.is-collapsed td{background:#eaf2e5}
.sales-date-group .grp-arrow{display:inline-block;width:14px;font-size:11px;color:var(--green-700)}
.sales-date-group .grp-meta{float:right;font-weight:400;font-size:11px;color:var(--muted);line-height:22px}
.sales-date-group .grp-meta b{color:var(--green-700);font-weight:600}
#weeklyPanel{scroll-margin-top:calc(var(--shead-top,64px) + 34px)}
.sales-img{width:48px;height:48px;object-fit:cover;border-radius:6px;border:1px solid var(--hair)}
.sales-actions button{margin-right:4px;padding:3px 8px;font-size:12px}
.sales-form-overlay{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:900;display:flex;align-items:center;justify-content:center}
.sales-form-card{background:var(--card);border-radius:12px;padding:24px;width:520px;max-width:92vw;max-height:85vh;overflow-y:auto;box-shadow:0 20px 60px rgba(0,0,0,.2)}
.sales-form-card h3{margin:0 0 16px;color:var(--green-800);font-size:18px;display:flex;justify-content:space-between;align-items:center}
.sales-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.sales-form-grid .full{grid-column:1/-1}
.sales-form-grid label{font-size:12px;color:var(--muted);font-weight:600;margin-bottom:3px;display:block}
.sales-form-grid input,.sales-form-grid select,.sales-form-grid textarea{width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:6px;font-size:14px;box-sizing:border-box}
.sales-form-grid textarea{resize:vertical;min-height:50px}
.sales-form-btns{display:flex;gap:8px;margin-top:18px;justify-content:flex-end}
.sales-photo-dropzone{position:relative;border:2px dashed var(--border);border-radius:8px;padding:14px;min-height:60px;transition:border-color .2s,background .2s;display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.sales-photo-dropzone.dragover{border-color:var(--green-600);background:#f0f7ed}
.sales-photo-grid{display:flex;flex-wrap:wrap;gap:10px;z-index:2}
.sales-photo-thumb{position:relative;width:72px;height:72px;border-radius:6px;overflow:hidden;border:1px solid var(--border);background:#f5f5f5;z-index:2}
.sales-photo-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.sales-photo-thumb .del{position:absolute;top:2px;right:2px;width:20px;height:20px;border-radius:50%;background:rgba(0,0,0,.55);color:#fff;border:none;cursor:pointer;font-size:12px;line-height:20px;text-align:center;padding:0;z-index:3}
.sales-photo-thumb .del:hover{background:rgba(0,0,0,.8)}
.sales-photo-dropzone .hint{color:var(--muted);font-size:13px;pointer-events:none;margin-left:4px}
.sales-photo-dropzone input[type=file]{position:absolute;inset:0;opacity:0;cursor:pointer;width:100%;height:100%;z-index:1}
.weekly-summary{background:var(--card);border-radius:var(--radius-sm);box-shadow:var(--shadow);padding:20px;margin-top:16px}
.weekly-summary h3{color:var(--green-800);margin:0 0 12px}
.weekly-cust{border:1px solid var(--hair);border-radius:8px;margin-bottom:12px;overflow:hidden}
.weekly-cust-head{background:var(--green-50);padding:10px 14px;display:flex;justify-content:space-between;align-items:center;font-weight:700}
.weekly-cust-body{padding:10px 14px}
.weekly-cust-body table{width:100%;font-size:12px;border-collapse:collapse}
.weekly-cust-body th,.weekly-cust-body td{padding:5px 8px;border-bottom:1px solid var(--hair);text-align:left}
.weekly-total{text-align:right;font-size:15px;font-weight:bold;color:var(--green-800);padding:12px;background:#f0f7f2;border-radius:6px;margin-top:8px}
.weekly-ledger{width:100%;border-collapse:collapse;font-size:12px;border:1px solid #d9d9d9}
.weekly-ledger th{background:#f4a460;color:#fff;padding:8px 6px;text-align:center;font-weight:600;border:1px solid #d9d9d9;white-space:nowrap}
.weekly-ledger td{padding:6px;border:1px solid #e0e0e0;vertical-align:middle;text-align:center}
.weekly-ledger td:nth-child(6),.weekly-ledger td:nth-child(7){text-align:right}
.weekly-ledger tbody tr:nth-child(even){background:#fff8f0}
.weekly-ledger tbody tr:hover{background:#fff2e6}
.weekly-ledger tfoot td{background:#fff2cc;font-weight:700;color:#333}
.weekly-ledger .wk-img{width:44px;height:44px;object-fit:cover;border:1px solid #e0e0e0;border-radius:4px}
.weekly-ledger .wk-imgs{display:flex;flex-wrap:wrap;gap:4px}
.weekly-ledger .wk-empty{color:#bbb}
.summary-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:12px;flex-wrap:wrap}
.summary-head h3{margin:0;font-size:17px;color:var(--green-800)}
`;

async function renderSales() {
  if (!document.getElementById('sales-style')) {
    const st = document.createElement('style');
    st.id = 'sales-style';
    st.textContent = SALES_CSS;
    document.head.appendChild(st);
  }

  const [cats, pmts] = await Promise.all([
    api('GET', '/sales/categories'),
    api('GET', '/sales/payments'),
  ]);
  state._salesCats = cats;
  state._salesPmts = pmts;

  const app = $('#app');
  app.innerHTML = `
    <div class="sales-toolbar">
      <input type="date" id="sfDateFrom" />
      <span>~</span>
      <input type="date" id="sfDateTo" />
      <input placeholder="搜索客户..." id="sfCustomer" style="width:140px" />
      <select id="sfCategory"><option value="">全部类别</option>${cats.map(c=>`<option>${esc(c)}</option>`).join('')}</select>
      <button class="btn sm" id="sfSearch">🔍 查询</button>
      <button class="btn sm primary" id="sfAdd">+ 登记销售</button>
      <button class="btn sm ghost" id="sfBatchPrint" title="勾选多张单子，可在一张纸上打印并调整排版">🖨️ 批量打印</button>
      <select id="sfSummaryCat" style="width:130px"><option value="">全部类别</option>${cats.map(c=>`<option>${esc(c)}</option>`).join('')}</select>
      <button class="btn sm amber" id="sfWeekly">📊 本周汇总</button>
      <button class="btn sm amber" id="sfMonthly">📅 本月汇总</button>
      <button class="btn sm ghost" id="sfToggleGroups" title="收起每日登记明细，一屏直接看到汇总">⊟ 收起明细</button>
      <button class="btn sm ghost" id="sfExport" title="按月份与收入类别导出销售明细表">📤 导出月度表</button>
    </div>
    <div id="salesList"></div>
    <div id="weeklyPanel" style="display:none"></div>
  `;

  // 默认日期：本月
  const now = new Date();
  $('#sfDateFrom').value = now.getFullYear() + '-' + String(now.getMonth()+1).padStart(2,'0') + '-01';
  $('#sfDateTo').value = now.toISOString().slice(0,10);

  $('#sfSearch').addEventListener('click', loadSalesList);
  $('#sfAdd').addEventListener('click', () => openSalesForm());
  // 无「登记销售记录」授权则隐藏登记入口
  if (!can('sales_create')) { const b = $('#sfAdd'); if (b) b.style.display = 'none'; }
  $('#sfWeekly').addEventListener('click', loadWeeklySummary);
  $('#sfMonthly').addEventListener('click', loadMonthlySummary);
  $('#sfCustomer').addEventListener('keydown', e => { if (e.key === 'Enter') loadSalesList(); });

  // 批量打印：勾选多张单子 → 一张纸打印多张
  $('#sfBatchPrint').addEventListener('click', batchPrintSales);
  $('#sfToggleGroups').addEventListener('click', toggleAllGroups);
  $('#sfExport').addEventListener('click', openSalesExport);
  // 点日期分组行 → 收起/展开当天明细（数字列很长时不至于一直滑）
  $('#salesList').addEventListener('click', e => {
    const g = e.target.closest && e.target.closest('tr.sales-date-group');
    if (!g) return;
    toggleGroup(g.dataset.date);
  });
  // 表头吸顶：跟随顶部导航栏高度（导航栏本身也是 sticky）
  const applyHeadTop = () => {
    const tb = document.querySelector('.topbar');
    document.documentElement.style.setProperty('--shead-top', ((tb ? tb.offsetHeight : 64) - 2) + 'px');
  };
  applyHeadTop();
  if (window.__salesHeadTop) window.removeEventListener('resize', window.__salesHeadTop);
  window.__salesHeadTop = applyHeadTop;
  window.addEventListener('resize', applyHeadTop);
  // 列表每次重绘都换 DOM，勾选事件用委托挂在容器上（容器本身不重建）
  $('#salesList').addEventListener('change', e => {
    if (e.target && e.target.id === 'salesSelAll') {
      const on = e.target.checked;
      // 只勾选当前可见（未被收起）的单子，避免把隐藏记录也打印出去
      document.querySelectorAll('.sales-sel').forEach(c => { if (c.offsetParent !== null) c.checked = on; });
    }
    updateSalesSelCount();
  });

  await loadSalesList();
}

async function loadSalesList() {
  const params = new URLSearchParams();
  const df = $('#sfDateFrom').value; if (df) params.set('date_from', df);
  const dt = $('#sfDateTo').value; if (dt) params.set('date_to', dt);
  const cu = $('#sfCustomer').value.trim(); if (cu) params.set('customer', cu);
  const cat = $('#sfCategory').value; if (cat) params.set('category', cat);

  const list = await api('GET', '/sales' + (params.toString() ? '?' + params : ''));
  const container = $('#salesList');

  if (!list.length) {
    container.innerHTML = '<p style="text-align:center;color:var(--muted);padding:40px">暂无销售记录</p>';
    return;
  }

  // 按日期分组（先聚合，才能在每个日期行上显示「N 笔 · 当日合计」）
  const groups = [];
  for (const s of list) {
    const d = s.sale_date || '';
    let g = groups[groups.length - 1];
    if (!g || g.date !== d) { g = { date: d, items: [], sales: 0, recharge: 0 }; groups.push(g); }
    g.items.push(s);
    g.sales += (parseFloat(s.sales_amount) || 0) + (parseFloat(s.sales_amount2) || 0);
    g.recharge += parseFloat(s.recharge_amount) || 0;
  }
  // 换了查询条件后，清掉不再出现的日期，避免收起状态串到别的日期范围
  if (state._salesCollapsed && state._salesCollapsed.size) {
    const valid = new Set(groups.map(g => g.date));
    for (const d of Array.from(state._salesCollapsed)) if (!valid.has(d)) state._salesCollapsed.delete(d);
  }

  let html = '<table class="sales-table"><thead><tr><th width="34"><input type="checkbox" id="salesSelAll" title="全选/取消全选"></th><th width="90">日期</th><th width="110">收入类别</th><th>商品名</th><th width="60">图片</th><th width="130">价格/折扣</th><th width="80">充值</th><th width="85">销售收入</th><th width="100">收款方式</th><th width="120">客户</th><th width="120">操作</th></tr></thead><tbody>';
  let totalSales = 0, totalRecharge = 0;

  for (const g of groups) {
    const d = g.date;
    const gd = esc(d);
    totalSales += g.sales;
    totalRecharge += g.recharge;
    // 日期分组行：可点击收起/展开当天明细
    html += `<tr class="sales-date-group" data-date="${gd}" title="点击收起/展开当天明细">
      <td colspan="11"><span class="grp-arrow">▾</span>📅 ${gd}
        <span class="grp-meta">${g.items.length} 笔 · 销售 <b>￥${g.sales.toFixed(2)}</b> · 充值 ￥${g.recharge.toFixed(2)}</span></td></tr>`;

    for (const s of g.items) {
      const sa = parseFloat(s.sales_amount) || 0;
      const sa2 = parseFloat(s.sales_amount2) || 0;
      const ra = parseFloat(s.recharge_amount) || 0;
      html += `<tr class="sales-row" data-group="${gd}">
        <td><input type="checkbox" class="sales-sel" value="${s.id}"></td>
        <td></td>
        <td>${esc(s.category)}</td>
        <td style="font-weight:500">${esc(s.product_name || '-')}</td>
        <td>${s.photo_url ? `<img src="${esc(s.photo_url)}" class="sales-img" onerror="this.style.display='none'">` : '-'}</td>
        <td style="font-size:12px;color:var(--muted)">${esc(s.price_note || '-')}</td>
        <td class="r">${ra > 0 ? '￥' + ra.toFixed(2) : ''}${s.recharge_payment_method ? `<br><span style="font-weight:400;font-size:11px;color:var(--muted)">${esc(s.recharge_payment_method)}</span>` : ''}</td>
        <td class="r" style="font-weight:600;color:var(--green-700)">￥${(sa + sa2).toFixed(2)}${sa2 > 0 ? `<br><span style="font-weight:400;font-size:11px;color:var(--muted)">${sa.toFixed(2)} + ${sa2.toFixed(2)}</span>` : ''}</td>
        <td>${esc(s.payment_method || '-')}${s.payment_method2 ? `<br><span style="font-size:11px;color:var(--muted)">+ ${esc(s.payment_method2)}</span>` : ''}</td>
        <td>${esc(s.customer_name || '-')}</td>
        <td class="sales-actions">
          <button class="btn sm ghost" onclick="printSaleReceipt(${s.id})">🖨️ 打印</button>
          ${can('sales_edit') ? `<button class="btn sm ghost" onclick="editSaleRecord(${s.id})">✏️ 编辑</button>` : ''}
          ${can('sales_delete') ? `<button class="btn sm ghost" onclick="deleteSaleRecord(${s.id})">🗑️</button>` : ''}
        </td>
      </tr>`;
    }
    html += `<tr class="sales-subtotal" data-group="${gd}"><td colspan="11" style="background:#f9f9f9;font-size:11px;color:#999;text-align:right;padding:2px 10px">本日小计：销售￥${g.sales.toFixed(2)} / 充值￥${g.recharge.toFixed(2)}</td></tr>`;
  }

  html += `<tr><td colspan="11" style="background:#e8f0e4;font-size:12px;text-align:right;padding:4px 10px;font-weight:bold;color:var(--green-800)">
    合计：销售￥${totalSales.toFixed(2)} · 充值￥${totalRecharge.toFixed(2)}
  </td></tr></tbody></table>`;
  container.innerHTML = html;
  applySalesCollapse();
  updateSalesSelCount();
}

// ---- 每日明细的收起/展开 ----
function applySalesCollapse() {
  const list = document.getElementById('salesList');
  if (!list) return;
  const set = state._salesCollapsed || (state._salesCollapsed = new Set());
  list.querySelectorAll('tr[data-group]').forEach(tr => {
    tr.style.display = set.has(tr.dataset.group) ? 'none' : '';
  });
  list.querySelectorAll('tr.sales-date-group').forEach(g => {
    const hid = set.has(g.dataset.date);
    g.classList.toggle('is-collapsed', hid);
    const a = g.querySelector('.grp-arrow');
    if (a) a.textContent = hid ? '▸' : '▾';
  });
  const btn = document.getElementById('sfToggleGroups');
  if (btn) {
    // 文案表示「点下去会发生什么」：还有展开的 → 收起全部；已全收 → 展开全部
    const all = Array.from(list.querySelectorAll('tr.sales-date-group')).map(g => g.dataset.date);
    btn.textContent = (all.length && all.some(d => !set.has(d))) ? '⊟ 收起明细' : '⊞ 展开明细';
  }
}

function toggleGroup(date) {
  if (!date) return;
  const set = state._salesCollapsed || (state._salesCollapsed = new Set());
  if (set.has(date)) set.delete(date); else set.add(date);
  applySalesCollapse();
}

function toggleAllGroups() {
  const set = state._salesCollapsed || (state._salesCollapsed = new Set());
  const all = Array.from(document.querySelectorAll('tr.sales-date-group')).map(g => g.dataset.date);
  if (!all.length) return toast('当前没有销售记录');
  // 还有展开的就全部收起，全收了就全部展开
  if (all.some(d => !set.has(d))) { all.forEach(d => set.add(d)); toast('已收起每日明细'); }
  else { set.clear(); toast('已展开每日明细'); }
  applySalesCollapse();
}

function collapseAllGroups() {
  const set = state._salesCollapsed || (state._salesCollapsed = new Set());
  document.querySelectorAll('tr.sales-date-group').forEach(g => set.add(g.dataset.date));
  applySalesCollapse();
}

function salesSelectedIds() {
  return Array.from(document.querySelectorAll('.sales-sel:checked')).map(c => c.value);
}

function updateSalesSelCount() {
  const n = salesSelectedIds().length;
  const btn = document.getElementById('sfBatchPrint');
  if (btn) btn.textContent = n ? '🖨️ 批量打印 (' + n + ')' : '🖨️ 批量打印';
  const all = document.getElementById('salesSelAll');
  if (all) {
    const total = document.querySelectorAll('.sales-sel').length;
    all.checked = total > 0 && n === total;
  }
}

// 月度销售明细导出：月份 + 收入类别双筛选，CSV / Excel 两种格式
function openSalesExport() {
  const cats = state._salesCats || [];
  const now = new Date();
  const thisMonth = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  // 默认跟随列表当前查询的月份，没查过就用本月
  const from = $('#sfDateFrom') ? $('#sfDateFrom').value : '';
  const month = from && from.length >= 7 ? from.slice(0, 7) : thisMonth;
  openDrawer();
  $('#drawerPanel').innerHTML = `
    <div class="dp-head"><h2>📤 导出月度销售明细</h2><button class="close" id="dClose">×</button></div>
    <div class="dp-body"><div class="section">
      <div class="grid">
        <div class="field"><label>月份（留空=全部日期）</label><input type="month" id="seMonth" value="${esc(month)}"></div>
        <div class="field"><label>收入类别</label><select id="seCat"><option value="">全部类别</option>${cats.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select></div>
        <div class="field full"><label>文件格式</label><select id="seFmt"><option value="xlsx">Excel 工作簿（.xlsx）</option><option value="csv">CSV（Excel 可直接打开）</option></select></div>
      </div>
      <div class="hint" style="margin-top:12px">按所选<b>月份</b>与<b>收入类别</b>导出全部销售登记明细，包含充值金额与充值收款方式、两组销售收入与收款方式、客户、备注、商品图片链接等。留空月份则导出全部日期。</div>
      <div style="margin-top:14px"><button class="btn" id="seGo">⬇ 下载数据表</button></div>
    </div></div>`;
  $('#dClose').addEventListener('click', closeDrawer);
  $('#seGo').addEventListener('click', async () => {
    const m = $('#seMonth').value;
    const cat = $('#seCat').value;
    const fmt = $('#seFmt').value;
    const params = new URLSearchParams();
    if (m) params.set('month', m);
    if (cat) params.set('category', cat);
    params.set('fmt', fmt);
    const filename = `销售明细_${m || '全部'}${cat ? '_' + cat : ''}.${fmt}`;
    toast('正在生成数据表...');
    try {
      await authedDownload('/sales/export?' + params.toString(), filename);
      closeDrawer();
      toast('已下载：' + filename);
    } catch (err) {
      toast('导出失败：' + (err && err.message ? err.message : String(err)));
    }
  });
}

function batchPrintSales() {
  const ids = salesSelectedIds();
  if (!ids.length) { alert('请先在列表左侧勾选要打印的单子（可多选）'); return; }
  // 直接开新窗口，不经过 api()，所以这里必须带完整的 /api 前缀
  window.open(`${API}/sales/print-batch?ids=${ids.join(',')}&token=${encodeURIComponent(state.token)}`, '_blank');
}

function openSalesForm(record) {
  const r = record || {};
  const cats = state._salesCats || [];
  const pmts = state._salesPmts || [];
  // 初始化图片列表：优先读 photo_urls 数组，兼容旧数据单张 photo_url
  const initPhotos = Array.isArray(r.photo_urls) ? r.photo_urls.slice()
    : (r.photo_url ? [r.photo_url] : []);

  // 收款方式选项：历史数据/接口传入的值若不在预设列表里，临时补一项，避免被默认值吞掉
  const payOptions = (cur, withEmpty, emptyLabel) => {
    const list = pmts.slice();
    if (cur && !list.includes(cur)) list.push(cur);
    const blank = withEmpty
      ? `<option value="" ${!cur ? 'selected' : ''}>${esc(emptyLabel || '（不填）')}</option>` : '';
    return blank + list.map(p => `<option value="${esc(p)}" ${cur === p ? 'selected' : ''}>${esc(p)}</option>`).join('');
  };

  const overlay = document.createElement('div');
  overlay.className = 'sales-form-overlay';
  overlay.innerHTML = `
    <div class="sales-form-card">
      <h3>${r.id ? '编辑销售记录' : '登记新销售'}<button class="btn sm ghost" id="sfClose">✕</button></h3>
      <div class="sales-form-grid">
        <div><label>日期 *</label><input type="date" id="efDate" value="${esc(r.sale_date || new Date().toISOString().slice(0,10))}" /></div>
        <div><label>收入类别 *</label><select id="efCat">${cats.map(c => `<option value="${c}" ${r.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
        <div class="full"><label>商品名称</label><input id="efProduct" value="${esc(r.product_name || '')}" placeholder="如：完美生日盆栽" /></div>
        <div class="full"><label>商品图片（可上传多张）</label>
          <div id="efPhotoDrop" class="sales-photo-dropzone">
            <div id="efPhotoGrid" class="sales-photo-grid"></div>
            <span id="efPhotoHint" class="hint">${initPhotos.length ? '已选 ' + initPhotos.length + ' 张，可继续点击、拖拽或 Ctrl+V 粘贴' : '点击选择 / 拖拽 / 按 Ctrl+V 粘贴图片'}</span>
            <input type="file" id="efPhoto" accept="image/*" multiple />
          </div>
        </div>
        <div><label>销售收入金额①（元）</label><input type="number" id="efSalesAmt" value="${r.sales_amount || ''}" step="0.01" min="0" placeholder="0.00（可填 0）" /></div>
        <div><label>收款方式①</label><select id="efPay">${payOptions(r.payment_method, true, '（无 / 不适用）')}</select></div>
        <div><label>销售收入金额②（元）</label><input type="number" id="efSalesAmt2" value="${r.sales_amount2 || ''}" step="0.01" min="0" placeholder="不拆分可留空" /></div>
        <div><label>收款方式②</label><select id="efPay2">${payOptions(r.payment_method2, true, '（不拆分）')}</select></div>
        <div><label>充值金额（元）</label><input type="number" id="efRechargeAmt" value="${r.recharge_amount || ''}" step="0.01" min="0" placeholder="0.00（可填 0）" /></div>
        <div><label>充值收款方式</label><select id="efPayRc">${payOptions(r.recharge_payment_method, true, '（不填）')}</select></div>
        <div class="full"><label>客户名称</label><input id="efCustomer" value="${esc(r.customer_name || '')}" placeholder="客户姓名/备注" /></div>
        <div class="full"><label>价格/折扣说明</label><textarea id="efPriceNote" placeholder="原价、折扣、套餐说明等">${esc(r.price_note || '')}</textarea></div>
        <div class="full"><label>备注</label><textarea id="efNote" placeholder="其他备注">${esc(r.note || '')}</textarea></div>
      </div>
      <div class="sales-form-btns">
        <button class="btn ghost" id="sfCancel">取消</button>
        <button class="btn primary" id="sfSave">${r.id ? '保存修改' : '登记'}</button>
      </div>
    </div>`;

  document.body.appendChild(overlay);

  // 图片上传（点击选择多张 + 拖拽多张上传）
  const photoDrop = $('#efPhotoDrop', overlay);
  const photoInput = $('#efPhoto', overlay);
  const photoGrid = $('#efPhotoGrid', overlay);
  const photoHint = $('#efPhotoHint', overlay);
  let photos = initPhotos.slice();

  function renderPhotos() {
    photoGrid.innerHTML = photos.map((u, i) =>
      `<div class="sales-photo-thumb"><img src="${esc(u)}"><button type="button" class="del" data-i="${i}">✕</button></div>`
    ).join('');
    photoGrid.querySelectorAll('.del').forEach(b => {
      b.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        photos.splice(Number(b.dataset.i), 1);
        renderPhotos();
      });
    });
    if (photoHint) {
      photoHint.textContent = photos.length
        ? `已选 ${photos.length} 张，可继续点击、拖拽或 Ctrl+V 粘贴`
        : '点击选择 / 拖拽 / 按 Ctrl+V 粘贴图片';
    }
  }
  renderPhotos();

  async function uploadSalesPhoto(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) return;
    if (!can('upload')) { toast('当前账号未开启「上传图片」授权'); return; }
    toast('上传中...');
    try {
      const b64 = await readFileAsDataURL(file);
      const r2 = await api('POST', '/upload', { data: b64, folder: 'sales' });
      if (r2.url) {
        photos.push(r2.url);
        renderPhotos();
        toast('已上传');
      } else {
        toast('上传失败' + (r2.error ? '：' + r2.error : ''));
      }
    } catch (err) {
      toast('上传失败：' + (err && err.message ? err.message : String(err)));
    }
  }

  if (photoInput) photoInput.addEventListener('change', e => {
    const files = Array.from(e.target.files || []);
    for (const f of files) uploadSalesPhoto(f);
    photoInput.value = '';  // 允许重复选择同一文件
  });

  if (photoDrop) {
    ['dragenter', 'dragover'].forEach(ev => photoDrop.addEventListener(ev, e => {
      e.preventDefault();
      e.stopPropagation();
      photoDrop.classList.add('dragover');
    }));
    ['dragleave', 'drop'].forEach(ev => photoDrop.addEventListener(ev, e => {
      e.preventDefault();
      e.stopPropagation();
      photoDrop.classList.remove('dragover');
    }));
    photoDrop.addEventListener('drop', e => {
      const files = Array.from(e.dataTransfer.files || []);
      for (const f of files) uploadSalesPhoto(f);
    });
  }

  // 粘贴上传：表单打开期间，Ctrl+V / ⌘+V 可直接粘贴截图或复制的图片
  // 只拦截「剪贴板里确实有图片」的粘贴，纯文字粘贴照常进入输入框
  function onPaste(e) {
    const cd = e.clipboardData;
    if (!cd) return;
    const files = [];
    Array.from(cd.items || []).forEach(it => {
      if (it.kind === 'file' && (it.type || '').indexOf('image/') === 0) {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    });
    if (!files.length) {
      // 兜底：部分浏览器 items 为空但 files 有值
      Array.from(cd.files || []).forEach(f => {
        if ((f.type || '').indexOf('image/') === 0) files.push(f);
      });
    }
    if (!files.length) return;
    e.preventDefault();
    files.forEach(f => uploadSalesPhoto(f));
  }
  document.addEventListener('paste', onPaste);

  function closeForm() {
    document.removeEventListener('paste', onPaste);
    overlay.remove();
  }

  $('#sfClose', overlay).onclick = () => closeForm();
  $('#sfCancel', overlay).onclick = () => closeForm();
  $('#sfSave', overlay).onclick = async () => {
    try {
      const body = {
        sale_date: $('#efDate', overlay).value,
        category: $('#efCat', overlay).value,
        product_name: $('#efProduct', overlay).value,
        photo_url: photos[0] || '',
        photo_urls: photos,
        price_note: $('#efPriceNote', overlay).value,
        // 金额一律转成数字再提交：空输入框传 '' 会让后端 float('') 抛异常（表现为 502）
        recharge_amount: parseFloat($('#efRechargeAmt', overlay).value) || 0,
        sales_amount: parseFloat($('#efSalesAmt', overlay).value) || 0,
        payment_method: $('#efPay', overlay).value,
        sales_amount2: parseFloat($('#efSalesAmt2', overlay).value) || 0,
        payment_method2: $('#efPay2', overlay).value,
        recharge_payment_method: $('#efPayRc', overlay).value,
        customer_name: $('#efCustomer', overlay).value,
        note: $('#efNote', overlay).value,
      };
      if (!body.category) return toast('收入类别必填');
      // 销售收入允许填 0：只有真正产生收入时才要求选对应收款方式
      if ((body.sales_amount > 0 || body.sales_amount2 > 0) && !body.payment_method)
        return toast('已填销售收入，请选择对应的「收款方式①」');
      if (body.sales_amount2 > 0 && !body.payment_method2)
        return toast('已填「销售收入金额②」，请选择对应的「收款方式②」');
      if (body.recharge_amount > 0 && !body.recharge_payment_method)
        return toast('已填「充值金额」，请选择「充值收款方式」');
      // 金额为 0 时清掉对应方式，避免落库成「有方式无金额」的脏数据
      if (!body.sales_amount && !body.sales_amount2) body.payment_method = '';
      if (!body.sales_amount2) body.payment_method2 = '';
      if (!body.recharge_amount) body.recharge_payment_method = '';

      let res;
      if (r.id) {
        res = await api('PUT', `/sales/${r.id}`, body);
      } else {
        res = await api('POST', '/sales', body);
      }
      if (res.error) return toast(res.error);
      toast(r.id ? '已修改' : '已登记');
      closeForm();
      await loadSalesList();
    } catch (err) {
      console.error(err);
      toast('保存失败：' + (err && err.message ? err.message : String(err)));
    }
  };
}

window.editSaleRecord = async function(id) {
  const r = await api('GET', `/sales/${id}`);
  if (r.error) return toast(r.error);
  openSalesForm(r);
};

window.deleteSaleRecord = async function(id) {
  if (!confirm('确认删除该条销售记录？')) return;
  const r = await api('DELETE', `/sales/${id}`);
  if (r.error) return toast(r.error);
  toast('已删除');
  await loadSalesList();
};

window.printSaleReceipt = function(id) {
  window.open(`/api/sales/${id}/print?token=${state.token}`, '_blank');
};

function buildLedgerHTML(title, rows, grandSales, grandRecharge) {
  if (!rows.length) {
    return `<div class="weekly-summary"><div class="summary-head"><h3>📊 ${title}</h3></div><p style="text-align:center;color:var(--muted);padding:30px">本周期暂无销售记录</p></div>`;
  }
  rows.sort((a, b) => a.sale_date.localeCompare(b.sale_date));
  let html = `<div class="weekly-summary">
    <div class="summary-head">
      <h3>📊 ${title}</h3>
      <div style="display:flex;gap:8px">
        <button class="btn sm ghost" onclick="expandAndScrollToList()">↑ 回到明细</button>
        <button class="btn sm ghost" onclick="printLedger('${title.replace(/'/g, "")}')">🖨️ 打印本表</button>
      </div>
    </div>
    <table class="weekly-ledger">
      <thead>
        <tr>
          <th>日期</th>
          <th>收入类别</th>
          <th>商品名</th>
          <th>图片</th>
          <th>销售价格及折扣</th>
          <th>充值金额</th>
          <th>销售收入金额</th>
          <th>收款方式</th>
          <th>客户</th>
          <th>销售单编号</th>
          <th>开票抬头</th>
          <th>备注</th>
        </tr>
      </thead>
      <tbody>`;

  for (const item of rows) {
    const sa = parseFloat(item.sales_amount) || 0;
    const sa2 = parseFloat(item.sales_amount2) || 0;
    const ra = parseFloat(item.recharge_amount) || 0;
    const code = 'SF-' + String(item.id).padStart(4, '0');
    let ph = item.photo_urls;
    if (typeof ph === 'string') { try { ph = JSON.parse(ph); } catch (e) { ph = []; } }
    if (!Array.isArray(ph)) ph = [];
    if (!ph.length && item.photo_url) ph = [item.photo_url];
    const phHtml = ph.length
      ? ph.map(u => `<img src="${esc(u)}" class="wk-img" onerror="this.style.display='none'">`).join('')
      : '<span class="wk-empty">-</span>';
    html += `<tr>
      <td>${esc(item.sale_date)}</td>
      <td>${esc(item.category)}</td>
      <td style="text-align:left">${esc(item.product_name || '-')}</td>
      <td><div class="wk-imgs">${phHtml}</div></td>
      <td style="text-align:left">${esc(item.price_note || '-')}</td>
      <td>${ra > 0 ? '￥' + ra.toFixed(2) : ''}</td>
      <td style="font-weight:600;color:#c65c2a">￥${(sa + sa2).toFixed(2)}${sa2 > 0 ? `<br><span style="font-weight:400;font-size:11px;color:#999">${sa.toFixed(2)} + ${sa2.toFixed(2)}</span>` : ''}</td>
      <td>${esc(item.payment_method || '-')}${item.payment_method2 ? `<br><span style="font-size:11px;color:#999">+ ${esc(item.payment_method2)}</span>` : ''}${item.recharge_payment_method ? `<br><span style="font-size:11px;color:#999">充值：${esc(item.recharge_payment_method)}</span>` : ''}</td>
      <td style="text-align:left">${esc(item.customer_name || '-')}</td>
      <td>${code}</td>
      <td><span class="wk-empty">-</span></td>
      <td style="text-align:left">${esc(item.note || '')}</td>
    </tr>`;
  }

  html += `</tbody>
      <tfoot>
        <tr>
          <td colspan="5" style="text-align:right">合计</td>
          <td style="text-align:right">￥${grandRecharge.toFixed(2)}</td>
          <td style="text-align:right">￥${grandSales.toFixed(2)}</td>
          <td colspan="5"></td>
        </tr>
      </tfoot>
    </table>
  </div>`;
  return html;
}

async function loadWeeklySummary() {
  toast('加载本周数据...');
  const cat = $('#sfSummaryCat').value;
  const params = new URLSearchParams();
  if (cat) params.set('category', cat);
  const data = await api('GET', '/sales/weekly' + (params.toString() ? '?' + params : ''));
  const panel = $('#weeklyPanel');
  panel.style.display = '';
  const custNames = Object.keys(data.customers || {});
  const title = `本周消费汇总${cat ? ' · ' + cat : ''}（${data.week_start} ~ ${data.week_end}）`;
  if (!custNames.length) { panel.innerHTML = buildLedgerHTML(title, [], 0, 0); scrollToSummary(); return; }
  const rows = [];
  for (const name of custNames) for (const item of data.customers[name].items) rows.push(item);
  panel.innerHTML = buildLedgerHTML(title, rows, data.grand_total_sales, data.grand_total_recharge);
  scrollToSummary();
}

// 汇总出结果后：自动收起每日明细 + 滚到汇总，省掉"一路滑过所有登记"的麻烦
function scrollToSummary() {
  collapseAllGroups();
  const panel = document.getElementById('weeklyPanel');
  if (!panel) return;
  setTimeout(() => { try { panel.scrollIntoView({ behavior: 'auto', block: 'start' }); } catch (e) { panel.scrollIntoView(); } }, 60);
}

async function loadMonthlySummary() {
  toast('加载本月数据...');
  const cat = $('#sfSummaryCat').value;
  const params = new URLSearchParams();
  if (cat) params.set('category', cat);
  const data = await api('GET', '/sales/monthly' + (params.toString() ? '?' + params : ''));
  const panel = $('#weeklyPanel');
  panel.style.display = '';
  const custNames = Object.keys(data.customers || {});
  const title = `本月消费汇总${cat ? ' · ' + cat : ''}（${data.date_start} ~ ${data.date_end}）`;
  if (!custNames.length) { panel.innerHTML = buildLedgerHTML(title, [], 0, 0); scrollToSummary(); return; }
  const rows = [];
  for (const name of custNames) for (const item of data.customers[name].items) rows.push(item);
  panel.innerHTML = buildLedgerHTML(title, rows, data.grand_total_sales, data.grand_total_recharge);
  scrollToSummary();
}

window.expandAndScrollToList = function () {
  if (state._salesCollapsed) state._salesCollapsed.clear();
  applySalesCollapse();
  const list = document.getElementById('salesList');
  if (list) { try { list.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { list.scrollIntoView(); } }
};

window.printLedger = function(title) {
  const panel = document.getElementById('weeklyPanel');
  if (!panel) return;
  const w = window.open('', '_blank');
  if (!w) { toast('请允许浏览器弹出窗口后重试'); return; }
  w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + title + '</title><style>'
    + 'body{font-family:"Microsoft YaHei","微软雅黑",sans-serif;padding:24px;color:#333}'
    + 'h2{text-align:center;margin:0 0 16px;font-size:20px}'
    + 'table{border-collapse:collapse;width:100%;font-size:12px}'
    + 'th{background:#f4a460;color:#fff;padding:8px;border:1px solid #d9d9d9;white-space:nowrap}'
    + 'td{padding:6px;border:1px solid #e0e0e0;vertical-align:middle;text-align:center}'
    + 'td:nth-child(6),td:nth-child(7){text-align:right}'
    + 'tbody tr:nth-child(even){background:#fff8f0}'
    + 'tfoot td{background:#fff2cc;font-weight:700}'
    + 'img.wk-img{width:44px;height:44px;object-fit:cover}'
    + '.wk-imgs{display:flex;flex-wrap:wrap;gap:4px;justify-content:center}'
    + '@media print{button{display:none}body{padding:0}}'
    + '</style></head><body><h2>' + title + '</h2>' + panel.innerHTML + '</body></html>');
  w.document.close();
  w.onload = function(){ setTimeout(function(){ w.print(); }, 300); };
};

init();
