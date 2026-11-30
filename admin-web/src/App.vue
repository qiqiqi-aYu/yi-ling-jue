<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { adminApi, getBaseUrl, getToken, setToken } from './api.js';
import {
  calcOddsSums,
  diffValues,
  isOddsMatrixValid,
  normalizeError,
  toMatrix,
} from './logic.js';

const token = ref(getToken());
const username = ref('admin');
const password = ref('');
const loginError = ref('');
const busy = reactive({ login: false, balance: false, odds: false, refresh: false });
const notice = reactive({ balance: '', odds: '', global: '' });

const balance = reactive({ rows: [], groups: [], spec: {}, cache: null });
const draft = reactive({});
const oddsRows = ref([]);

const GROUP_LABELS = {
  economy: '经济',
  combat: '战斗',
  battle: '战斗过程',
  rank: '积分',
  system: '系统',
};

// 概率合计与可提交性判定集中在 src/logic.js，可被 Node 测试直接断言
const oddsByLevel = computed(() => toMatrix(oddsRows.value));
const oddsSums = computed(() => calcOddsSums(oddsRows.value));
const oddsValid = computed(() => isOddsMatrixValid(oddsRows.value));

function setOdds(level, cost, value) {
  const row = oddsRows.value.find((item) => item.level === level && item.cost === cost);
  if (row) row.probability = value;
}

function handleError(err, target = 'global') {
  notice[target] = normalizeError({ code: err.code, message: err.message || '操作失败' }, 0);
}

async function doLogin() {
  busy.login = true;
  loginError.value = '';
  try {
    const data = await adminApi.login(username.value.trim(), password.value);
    setToken(data.token);
    token.value = data.token;
    password.value = '';
    await loadAll();
  } catch (err) {
    loginError.value = err.message || '登录失败';
  } finally {
    busy.login = false;
  }
}

function logout() {
  setToken('');
  token.value = '';
  balance.rows = [];
  oddsRows.value = [];
}

async function loadAll() {
  try {
    const [balanceData, oddsData] = await Promise.all([
      adminApi.configBalance(),
      adminApi.configOdds(),
    ]);
    balance.rows = balanceData.rows;
    balance.groups = balanceData.groups;
    balance.spec = balanceData.spec;
    balance.cache = balanceData.cache;
    Object.keys(draft).forEach((key) => delete draft[key]);
    for (const row of balance.rows) draft[row.config_key] = row.config_value;

    oddsRows.value = oddsData.rows.map((row) => ({
      level: row.level,
      cost: row.cost,
      probability: Number(row.probability).toFixed(4),
    }));
  } catch (err) {
    handleError(err);
    if (err.code === 2001) logout();
  }
}

async function saveBalance() {
  busy.balance = true;
  notice.balance = '';
  try {
    const values = diffValues(balance.rows, draft, balance.spec);
    if (Object.keys(values).length === 0) {
      notice.balance = '没有需要保存的改动';
      return;
    }
    const data = await adminApi.updateBalance(values, '后台数值配置页');
    notice.balance = `已保存 ${data.updated.length} 项，配置版本 ${data.version}`;
    await loadAll();
  } catch (err) {
    handleError(err, 'balance');
  } finally {
    busy.balance = false;
  }
}

async function saveOdds() {
  busy.odds = true;
  notice.odds = '';
  try {
    if (!oddsValid.value) throw new Error('每级 5 档概率之和必须等于 1.0000');
    const data = await adminApi.updateOdds(oddsRows.value, '后台概率矩阵页');
    notice.odds = `已保存 ${data.updatedCells} 格，配置版本 ${data.version}`;
    await loadAll();
  } catch (err) {
    handleError(err, 'odds');
  } finally {
    busy.odds = false;
  }
}

async function doRefresh() {
  busy.refresh = true;
  notice.global = '';
  try {
    const data = await adminApi.refresh();
    notice.global = `缓存已刷新，版本 ${data.version}，告警 ${data.warnings.length} 条`;
  } catch (err) {
    handleError(err);
  } finally {
    busy.refresh = false;
  }
}

onMounted(() => { if (token.value) loadAll(); });
</script>

<template>
  <div class="admin-shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark">弈</span>
        <div>
          <h1>弈灵诀 · 数值配置</h1>
          <p>后端权威 · 改动即时生效，无需重启服务</p>
        </div>
      </div>
      <div v-if="token" class="topbar-actions">
        <span class="endpoint">{{ getBaseUrl() }}</span>
        <button class="btn ghost" :disabled="busy.refresh" @click="doRefresh">
          {{ busy.refresh ? '刷新中…' : '刷新缓存' }}
        </button>
        <button class="btn ghost" @click="logout">退出</button>
      </div>
    </header>

    <section v-if="!token" class="login-card">
      <h2>管理员登录</h2>
      <label>账号<input v-model="username" autocomplete="username" /></label>
      <label>密码<input v-model="password" type="password" autocomplete="current-password" /></label>
      <button class="btn primary" :disabled="busy.login" @click="doLogin">
        {{ busy.login ? '登录中…' : '登录' }}
      </button>
      <p v-if="loginError" class="error">{{ loginError }}</p>
    </section>

    <main v-else class="content">
      <p v-if="notice.global" class="notice">{{ notice.global }}</p>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>标量参数</h2>
            <p>只允许修改已登记的 int / decimal 参数；JSON 配置显示为只读</p>
          </div>
          <button class="btn primary" :disabled="busy.balance" @click="saveBalance">
            {{ busy.balance ? '保存中…' : '保存标量配置' }}
          </button>
        </div>
        <p v-if="notice.balance" class="notice">{{ notice.balance }}</p>

        <div v-for="group in balance.groups" :key="group" class="group">
          <h3>{{ GROUP_LABELS[group] || group }}</h3>
          <div class="param-grid">
            <label v-for="row in balance.rows.filter((item) => item.group_name === group)" :key="row.config_key" class="param">
              <span class="param-name">{{ row.config_key }}</span>
              <input
                v-model="draft[row.config_key]"
                :readonly="!balance.spec[row.config_key]"
                :class="{ readonly: !balance.spec[row.config_key] }"
              />
              <span class="param-remark">{{ row.remark || balance.spec[row.config_key]?.field || '' }}</span>
            </label>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>商店出卡概率矩阵</h2>
            <p>9 级 × 5 费；每级合计必须严格等于 1.0000，否则整批拒绝</p>
          </div>
          <button class="btn primary" :disabled="busy.odds || !oddsValid" @click="saveOdds">
            {{ busy.odds ? '保存中…' : '保存概率矩阵' }}
          </button>
        </div>
        <p v-if="notice.odds" class="notice">{{ notice.odds }}</p>

        <div class="table-wrap">
          <table class="odds-table">
            <thead>
              <tr>
                <th>等级 \ 费用</th>
                <th v-for="cost in 5" :key="cost">{{ cost }} 费</th>
                <th>合计</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="level in 9" :key="level">
                <th>{{ level }} 级</th>
                <td v-for="cost in 5" :key="cost">
                  <input
                    :value="oddsByLevel[level]?.[cost] ?? ''"
                    @input="setOdds(level, cost, $event.target.value)"
                  />
                </td>
                <td :class="{ ok: oddsSums[level] === 10000, bad: oddsSums[level] !== 10000 }">
                  {{ (oddsSums[level] / 10000).toFixed(4) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="hint">合计列显示的是提交值；后端会再做一次整数单位校验，防止浮点误差。</p>
      </section>
    </main>
  </div>
</template>
