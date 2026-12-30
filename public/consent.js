let capabilityVersion = '';
let resourceCatalog = [];
const state = {
  stateKey: '', client: null, account: null,
  requested: new Set(), selected: {}, stage: 'configure', submitting: false, loading: false,
  scopeResolution: { source: 'client_request', status: 'empty' }
};
const shell = document.getElementById('shell');
const resourceList = document.getElementById('resource-list');
const configureError = document.getElementById('configure-error');
const AGENT_BUDGET_NOTICE = 'This client can start agents that spend your OrgX budget.';
const CONSENT_REQUEST_TIMEOUT_MS = 15_000;
const viewedStages = new Set();

// This is a same-origin breadcrumb only. The server resolves its own account
// and attempt from the opaque session; credentials and display data stay here.
function traceConsent(stage, reason) {
  if (!state.stateKey || navigator.doNotTrack === '1' || window.doNotTrack === '1') return;
  if (stage !== 'consent_failed' && viewedStages.has(stage)) return;
  viewedStages.add(stage);
  const body = JSON.stringify({ state_key: state.stateKey, stage, ...(reason ? { reason } : {}) });
  try {
    if (navigator.sendBeacon?.('/oauth/consent-trace', new Blob([body], { type: 'application/json' }))) return;
    void fetch('/oauth/consent-trace', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      credentials: 'same-origin', keepalive: true
    }).catch(() => {});
  } catch {
    // Optional measurement must never delay or break authorization.
  }
}

class ConsentRequestError extends Error {
  constructor(message, reason) {
    super(message);
    this.reason = reason;
  }
}

async function fetchConsentJson(url, options = {}) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new ConsentRequestError('OrgX did not respond within 15 seconds.', 'request_timeout'));
      controller.abort();
    }, CONSENT_REQUEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch(url, { ...options, signal: controller.signal });
        const payload = await response.json();
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new ConsentRequestError('OrgX returned an invalid authorization response.', 'invalid_response');
        }
        if (!response.ok) {
          throw new ConsentRequestError(
            payload.error_description || 'OrgX could not load this authorization request.',
            response.status === 410 || payload.error === 'authorization_session_expired'
              ? 'session_expired' : 'invalid_response'
          );
        }
        return payload;
      })(),
      deadline
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function consentFailureReason(error) {
  if (error instanceof ConsentRequestError) return error.reason;
  return error instanceof TypeError ? 'network_error' : 'invalid_response';
}

function showConsentError(title, error, retryLoading = false) {
  traceConsent('consent_failed', consentFailureReason(error));
  document.getElementById('context-panel').hidden = true;
  document.getElementById('panel').hidden = true;
  const status = document.getElementById('status-panel');
  status.classList.add('active');
  const message = error instanceof Error ? error.message : 'OrgX could not finish this connection.';
  status.innerHTML = `<div class="status-content"><div class="orgx-icon" style="margin:0 auto 18px">!</div><h2>${escapeHtml(title)}</h2><p>${escapeHtml(message)}</p><p>Return to your MCP client and start the OrgX connection again.</p>${retryLoading ? '<button class="button primary" id="retry-loading" type="button">Retry loading</button>' : ''}</div>`;
  if (retryLoading) {
    document.getElementById('retry-loading').addEventListener('click', loadConsent);
  }
  shell.classList.remove('loading');
  shell.setAttribute('aria-busy', 'false');
}

const CLIENT_ICON_PATHS = {
  openai: 'M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365 2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z',
  claude: 'm4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z',
  cursor: 'M11.503.131 1.891 5.678a.84.84 0 0 0-.42.726v11.188c0 .3.162.575.42.724l9.609 5.55a1 1 0 0 0 .998 0l9.61-5.55a.84.84 0 0 0 .42-.724V6.404a.84.84 0 0 0-.42-.726L12.497.131a1.01 1.01 0 0 0-.996 0M2.657 6.338h18.55c.263 0 .43.287.297.515L12.23 22.918c-.062.107-.229.064-.229-.06V12.335a.59.59 0 0 0-.295-.51l-9.11-5.257c-.109-.063-.064-.23.061-.23',
  copilot: 'M23.922 16.997C23.061 18.492 18.063 22.02 12 22.02 5.937 22.02.939 18.492.078 16.997A.641.641 0 0 1 0 16.741v-2.869a.883.883 0 0 1 .053-.22c.372-.935 1.347-2.292 2.605-2.656.167-.429.414-1.055.644-1.517a10.098 10.098 0 0 1-.052-1.086c0-1.331.282-2.499 1.132-3.368.397-.406.89-.717 1.474-.952C7.255 2.937 9.248 1.98 11.978 1.98c2.731 0 4.767.957 6.166 2.093.584.235 1.077.546 1.474.952.85.869 1.132 2.037 1.132 3.368 0 .368-.014.733-.052 1.086.23.462.477 1.088.644 1.517 1.258.364 2.233 1.721 2.605 2.656a.841.841 0 0 1 .053.22v2.869a.641.641 0 0 1-.078.256Zm-11.75-5.992h-.344a4.359 4.359 0 0 1-.355.508c-.77.947-1.918 1.492-3.508 1.492-1.725 0-2.989-.359-3.782-1.259a2.137 2.137 0 0 1-.085-.104L4 11.746v6.585c1.435.779 4.514 2.179 8 2.179 3.486 0 6.565-1.4 8-2.179v-6.585l-.098-.104s-.033.045-.085.104c-.793.9-2.057 1.259-3.782 1.259-1.59 0-2.738-.545-3.508-1.492a4.359 4.359 0 0 1-.355-.508Zm2.328 3.25c.549 0 1 .451 1 1v2c0 .549-.451 1-1 1-.549 0-1-.451-1-1v-2c0-.549.451-1 1-1Zm-5 0c.549 0 1 .451 1 1v2c0 .549-.451 1-1 1-.549 0-1-.451-1-1v-2c0-.549.451-1 1-1Z',
  windsurf: 'M23.55 5.067c-1.2038-.002-2.1806.973-2.1806 2.1765v4.8676c0 .972-.8035 1.7594-1.7597 1.7594-.568 0-1.1352-.286-1.4718-.7659l-4.9713-7.1003c-.4125-.5896-1.0837-.941-1.8103-.941-1.1334 0-2.1533.9635-2.1533 2.153v4.8957c0 .972-.7969 1.7594-1.7596 1.7594-.57 0-1.1363-.286-1.4728-.7658L.4076 5.1598C.2822 4.9798 0 5.0688 0 5.2882v4.2452c0 .2147.0656.4228.1884.599l5.4748 7.8183c.3234.462.8006.8052 1.3509.9298 1.3771.313 2.6446-.747 2.6446-2.0977v-4.893c0-.972.7875-1.7593 1.7596-1.7593h.003a1.798 1.798 0 0 1 1.4718.7658l4.9723 7.0994c.4135.5905 1.05.941 1.8093.941 1.1587 0 2.1515-.9645 2.1515-2.153v-4.8948c0-.972.7875-1.7594 1.7596-1.7594h.194a.22.22 0 0 0 .2204-.2202v-4.622a.22.22 0 0 0-.2203-.2203Z',
  zed: 'M2.25 1.5a.75.75 0 0 0-.75.75v16.5H0V2.25A2.25 2.25 0 0 1 2.25 0h20.095c1.002 0 1.504 1.212.795 1.92L10.764 14.298h3.486V12.75h1.5v1.922a1.125 1.125 0 0 1-1.125 1.125H9.264l-2.578 2.578h11.689V9h1.5v9.375a1.5 1.5 0 0 1-1.5 1.5H5.185L2.562 22.5H21.75a.75.75 0 0 0 .75-.75V5.25H24v16.5A2.25 2.25 0 0 1 21.75 24H1.655C.653 24 .151 22.788.86 22.08L13.19 9.75H9.75v1.5h-1.5V9.375A1.125 1.125 0 0 1 9.375 8.25h5.314l2.625-2.625H5.625V15h-1.5V5.625a1.5 1.5 0 0 1 1.5-1.5h13.19L21.438 1.5z',
  raycast: 'M6.004 15.492v2.504L0 11.992l1.258-1.249Zm2.504 2.504H6.004L12.008 24l1.253-1.253zm14.24-4.747L24 11.997 12.003 0 10.75 1.251 15.491 6h-2.865L9.317 2.692 8.065 3.944l2.06 2.06H8.691v9.31H18v-1.432l2.06 2.06 1.252-1.252-3.312-3.32V8.506ZM6.63 5.372 5.38 6.625l1.342 1.343 1.251-1.253Zm10.655 10.655-1.247 1.251 1.342 1.343 1.253-1.251zM3.944 8.059 2.692 9.31l3.312 3.314v-2.506zm9.936 9.937h-2.504l3.314 3.312 1.25-1.252z',
  gemini: 'M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81',
};

function pathIcon(path, color = 'currentColor') {
  return `<svg viewBox="0 0 24 24" focusable="false"><path fill="${color}" d="${path}"></path></svg>`;
}

function clientIconMarkup(kind) {
  if (kind === 'chatgpt' || kind === 'codex') return pathIcon(CLIENT_ICON_PATHS.openai);
  if (kind === 'claude') return pathIcon(CLIENT_ICON_PATHS.claude, '#D97757');
  if (kind === 'cursor') return pathIcon(CLIENT_ICON_PATHS.cursor);
  if (kind === 'github_copilot') return pathIcon(CLIENT_ICON_PATHS.copilot);
  if (kind === 'windsurf') return pathIcon(CLIENT_ICON_PATHS.windsurf);
  if (kind === 'zed') return pathIcon(CLIENT_ICON_PATHS.zed);
  if (kind === 'raycast') return pathIcon(CLIENT_ICON_PATHS.raycast, '#FF6363');
  if (kind === 'gemini') return pathIcon(CLIENT_ICON_PATHS.gemini, '#8AB4F8');
  if (kind === 'grok') return '<svg viewBox="0 0 24 24" focusable="false"><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 20 20 4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  if (kind === 'vscode') return '<svg viewBox="0 0 40 40" focusable="false"><path fill="#23A8F2" fill-rule="evenodd" d="M26.02 34.13a1.8 1.8 0 0 0 1.43-.06l5.93-2.85a1.8 1.8 0 0 0 1.02-1.62V10.25a1.8 1.8 0 0 0-1.02-1.62l-5.93-2.85a1.8 1.8 0 0 0-2.04.35L14.05 16.48 9.11 12.73a1.2 1.2 0 0 0-1.53.07l-1.59 1.44a1.2 1.2 0 0 0 0 1.77l4.29 3.92-4.29 3.91a1.2 1.2 0 0 0 0 1.77l1.59 1.44a1.2 1.2 0 0 0 1.53.07l4.94-3.75 11.36 10.36c.18.18.38.31.61.4Zm1.18-20.74-8.61 6.54 8.61 6.53V13.39Z"/></svg>';
  if (kind === 'cline') return '<svg viewBox="0 0 466.73 487.04" focusable="false"><path fill="currentColor" d="M463.6,275.08l-29.26-58.75v-33.83c0-56.08-45.01-101.5-100.53-101.5h-50.01c3.62-7.43,5.61-15.79,5.61-24.61,0-31.17-25.08-56.39-56.07-56.39s-56.07,25.22-56.07,56.39c0,8.82,1.99,17.17,5.61,24.61h-50.01c-55.51,0-100.52,45.42-100.52,101.5v33.83l-29.87,58.59c-3.01,5.9-3.01,12.92,0,18.81l29.87,57.93v33.83c0,56.08,45.01,101.5,100.52,101.5h200.95c55.51,0,100.53-45.42,100.53-101.5v-33.83l29.21-58.13c2.9-5.79,2.9-12.61.05-18.46ZM202.75,322.96c0,25.48-20.54,46.14-45.88,46.14s-45.88-20.66-45.88-46.14v-82.02c0-25.48,20.54-46.14,45.88-46.14s45.88,20.66,45.88,46.14v82.02ZM350.58,322.96c0,25.48-20.54,46.14-45.88,46.14s-45.88-20.66-45.88-46.14v-82.02c0-25.48,20.54-46.14,45.88-46.14s45.88,20.66,45.88,46.14v82.02Z"/></svg>';
  if (kind === 'opencode') return '<svg viewBox="0 0 16 16" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="M13 14H3V2h10v12Zm-2.5-9.6h-5v7.2h5V4.4Z"/></svg>';
  if (kind === 'openclaw') return '<svg viewBox="0 0 16 16" focusable="false" shape-rendering="crispEdges"><g fill="#FF4F40"><path d="M5 3h6v1H5zM4 4h8v1H4zM3 5h10v3H3zM4 8h8v1H4zM5 9h6v1H5zm0 3h6v1H5zm1 1h4v1H6z"/></g><path fill="#F5FBFF" d="M6 4h1v2H6zm3 0h1v2H9z"/><path fill="#081016" d="M6 5h1v1H6zm3 0h1v1H9z"/></svg>';
  if (kind === 'continue') return '<svg viewBox="0 0 13 13" focusable="false"><path fill="currentColor" d="M2.5 1.25h3.25v1.5H4v1.5H2.5v-3Zm4.75 0h3.25v3H9v-1.5H7.25v-1.5ZM2.5 5.75H4v1.5H2.5v-1.5Zm6.5 0h1.5v1.5H9v-1.5ZM2.5 8.75H4v1.5h1.75v1.5H2.5v-3Zm6.5 0h1.5v3H7.25v-1.5H9v-1.5Z"/></svg>';
  if (kind === 'roo_code') return '<svg viewBox="0 0 96 96" focusable="false"><path fill="currentColor" d="M78.99,21.9l-1.73,6.24c-.09.33-.44.52-.77.42l-28.11-8.71c-.19-.06-.41-.02-.56.11l-28.95,23.22c-.08.07-.18.11-.29.13l-17.25,2.66c-.31.05-.53.32-.52.63l.11,2.47c.01.31.26.56.57.58l20.08,1.23c.11,0,.22-.02.31-.06l14.64-7.4c.21-.11.46-.08.64.06l9.37,7.03c.16.12.25.3.24.49l-.09,11.65c0,.13.04.25.11.35l14.74,21.15c.11.16.3.26.5.26h5.03c.46,0,.76-.5.54-.9l-10.87-19.92c-.1-.18-.1-.4,0-.58l5.51-10.48c.06-.11.15-.2.26-.26l19.56-9.92c.2-.1.43-.09.62.04l5.6,3.73c.1.07.22.1.34.1h5.15c.48,0,.77-.52.52-.93l-14.2-23.52c-.28-.46-.97-.36-1.11.15Z"/></svg>';
  if (kind === 'goose') return '<svg viewBox="0 0 24 24" focusable="false"><path fill="#F472B6" d="M20.9093 19.3861L19.5185 18.2413C18.7624 17.619 18.1189 16.8713 17.6157 16.0313C16.9205 14.8706 15.9599 13.8912 14.8133 13.1735L14.2533 12.8475C14.0614 12.7141 13.9276 12.5062 13.9086 12.2716C13.8963 12.1204 13.9326 11.9852 14.0171 11.8662C14.3087 11.4553 15.896 9.74698 16.1722 9.51845C16.528 9.22442 16.9243 8.97987 17.2921 8.69986C17.3443 8.66 17.3968 8.62035 17.4485 8.57989C17.5725 8.48195 17.6838 8.383 17.7724 8.26563C18.2036 7.76631 18.195 7.3443 18.195 7.3443C18.1497 7.23133 17.9847 6.88163 17.6492 6.71759C17.9458 6.71178 18.2805 6.82294 18.4323 6.97156C18.6148 6.68534 18.7328 6.49967 18.9162 6.18762C18.9599 6.11352 18.9831 5.97652 18.8996 5.89981C18.7672 5.7606 18.6302 5.78384 18.5561 5.8275C18.1503 6.06625 17.7555 6.32322 17.3996 6.54855C17.3996 6.54855 16.9778 6.53973 16.4783 6.97116C16.3607 7.05989 16.2618 7.17125 16.1688 7.28902C16.1234 7.3465 16.0837 7.39898 16.0441 7.45145C15.7639 7.81939 15.5195 8.21556 15.2255 8.57128C14.9971 8.84768 13.2887 10.4348 12.8777 10.7264C12.7587 10.8109 12.6237 10.8474 12.4723 10.835C12.2379 10.8161 12.0298 10.6821 11.8965 10.4903L11.5704 9.93024C10.8527 8.78318 9.87332 7.82299 8.71264 7.12778C7.87262 6.62466 7.12514 5.98092 6.50264 5.22503L5.35778 3.83421C5.3013 3.76571 5.19314 3.77693 5.15268 3.85585C5.02249 4.10941 4.77393 4.64479 4.58346 5.36483C4.57885 5.38186 4.58286 5.39988 4.59407 5.4135C4.83082 5.69952 5.37901 6.32983 6.03196 6.863C6.07742 6.90005 6.04017 6.97336 5.98369 6.95774C5.42047 6.80432 4.87288 6.55796 4.46308 6.34805C4.42964 6.33103 4.38918 6.35226 4.38437 6.38951C4.32068 6.89985 4.30425 7.46027 4.37155 8.05112C4.37355 8.07035 4.38577 8.08697 4.4036 8.09479C4.87088 8.29808 5.61816 8.59311 6.40269 8.78078C6.45958 8.7944 6.45777 8.87632 6.40029 8.88733C5.78941 9.0023 5.14968 9.02794 4.62973 9.02113C4.59327 9.02073 4.56643 9.05518 4.57625 9.09023C4.6806 9.45896 4.822 9.8339 5.00847 10.2115C5.08559 10.3811 5.16951 10.5475 5.25944 10.7104C5.27486 10.7382 5.3047 10.7548 5.33655 10.7534C5.76577 10.7324 6.28452 10.6871 6.80608 10.595C6.89501 10.5794 6.94268 10.6964 6.86757 10.7466C6.51345 10.9834 6.13571 11.1873 5.7844 11.3551C5.73733 11.3777 5.72211 11.4378 5.75315 11.4797C5.96186 11.7625 6.19139 12.0301 6.44075 12.2794C6.44075 12.2794 7.66853 13.5441 7.70198 13.6432C8.41841 12.9096 9.59612 12.0964 10.8966 11.3864C9.15488 12.8036 8.18387 13.8499 7.69517 14.4444L7.35447 14.9225C7.17742 15.1708 7.02379 15.4346 6.89541 15.7112C6.46579 16.6356 5.75756 18.5051 5.75756 18.5051C5.70328 18.6515 5.74754 18.7959 5.84168 18.89C5.94924 18.9976 6.09345 19.0416 6.23986 18.9874C6.23986 18.9874 8.10897 18.2791 9.03371 17.8495C9.31031 17.7211 9.57429 17.5673 9.82245 17.3905L10.349 17.0153C10.6278 16.8166 11.0096 16.8483 11.2517 17.0904L12.4655 18.3042C12.7148 18.5535 12.9824 18.7831 13.2652 18.9918C13.3073 19.0226 13.3672 19.0076 13.3898 18.9605C13.5579 18.6094 13.7618 18.2313 13.9983 17.8774C14.0486 17.8022 14.1657 17.8501 14.1499 17.9388C14.0576 18.4606 14.0127 18.9794 13.9915 19.4084C13.9899 19.44 14.0067 19.4701 14.0345 19.4855C14.1972 19.5756 14.3636 19.6595 14.5335 19.7364C14.911 19.9229 15.2862 20.0645 15.6547 20.1687C15.6897 20.1785 15.7242 20.1516 15.7238 20.1152C15.7168 19.595 15.7424 18.9553 15.8576 18.3446C15.8684 18.2869 15.9503 18.2851 15.9641 18.3422C16.1516 19.127 16.4466 19.8742 16.6501 20.3413C16.6579 20.3591 16.6744 20.3712 16.6938 20.3734C17.2847 20.4407 17.8451 20.4242 18.3554 20.3606C18.3929 20.3559 18.4141 20.3155 18.3969 20.2818C18.187 19.872 17.9406 19.3241 17.7872 18.7612C17.7718 18.7046 17.8449 18.6675 17.8819 18.713C18.4151 19.3659 19.0454 19.9141 19.3314 20.1508C19.345 20.1621 19.3633 20.1659 19.3801 20.1615C20.1003 19.9712 20.6357 19.7226 20.8891 19.5922C20.968 19.5518 20.9792 19.4436 20.9107 19.3871L20.9093 19.3861Z"/></svg>';
  if (kind === 'unverified') return '<svg viewBox="0 0 24 24" focusable="false"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-dasharray="3 2.5"/><path d="M9.7 9.5a2.5 2.5 0 0 1 4.7.9c0 1.7-2.4 2-2.4 3.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="12" cy="17" r="1" fill="currentColor"/></svg>';
  if (kind === 'local') return '<svg viewBox="0 0 24 24" focusable="false"><rect x="3" y="4" width="18" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3 8h18M7 12l2 2-2 2m4 0h4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return '<svg viewBox="0 0 24 24" focusable="false"><rect x="3" y="4" width="18" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3 8h18M7 12l2 2-2 2m4 0h4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

const CLIENT_ICON_KINDS = new Set([
  'chatgpt', 'codex', 'claude', 'cursor', 'vscode', 'github_copilot',
  'windsurf', 'zed', 'cline', 'roo_code', 'continue', 'raycast',
  'gemini', 'grok', 'goose', 'openclaw', 'opencode', 'local', 'unverified'
]);

function resolveClientKind(value) {
  return CLIENT_ICON_KINDS.has(value) ? value : 'unverified';
}

function renderClientIdentity() {
  const icon = document.getElementById('client-icon');
  const identity = document.getElementById('client-identity-status');
  const copy = document.getElementById('client-identity-copy');
  const kind = resolveClientKind(state.client.icon);
  const trust = state.client.identity_trust || 'unverified';
  document.documentElement.dataset.clientKind = kind;
  icon.dataset.clientKind = kind;
  icon.innerHTML = clientIconMarkup(kind);
  document.getElementById('field-client-mark').innerHTML = clientIconMarkup(kind);
  identity.classList.remove('verified', 'reported');
  if (trust === 'verified_redirect') {
    identity.classList.add('verified');
    copy.textContent = `Verified return domain · ${state.client.redirect_host}`;
  } else if (trust === 'registered_metadata') {
    identity.classList.add('reported');
    copy.textContent = 'Name supplied by this OAuth client';
  } else if (trust === 'local_callback') {
    copy.textContent = 'Returns to an application on this device';
  } else {
    copy.textContent = `Unverified client · ${state.client.redirect_host}`;
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
function availableLevels(resource) {
  const levels = ['none'];
  if (resource.read && state.requested.has(resource.read)) levels.push('read');
  if (resource.write && state.requested.has(resource.write)) levels.push('write');
  return levels;
}
function scopesForResource(resource, level) {
  if (level === 'none') return [];
  if (level === 'read') {
    return resource.read && state.requested.has(resource.read) ? [resource.read] : [];
  }
  return [resource.read, resource.write].filter((scope) => scope && state.requested.has(scope));
}
function detectPreset() {
  const rows = resourceCatalog
    .map((resource) => ({
      levels: availableLevels(resource), value: state.selected[resource.id] ?? 'none'
    }))
    .filter(({ levels }) => levels.length > 1);
  if (rows.length === 0) return 'none';
  if (rows.every(({ levels, value }) => value === (levels.includes('read') ? 'read' : 'none'))) return 'read';
  if (rows.every(({ levels, value }) => value === (levels.includes('write') ? 'write' : levels.includes('read') ? 'read' : 'none'))) return 'operate';
  return 'custom';
}
function updatePresetState(activePreset) {
  document.querySelectorAll('[data-preset]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.preset === activePreset));
  });
}
function setPreset(preset) {
  if (preset !== 'custom') {
    for (const resource of resourceCatalog) {
      const levels = availableLevels(resource);
      state.selected[resource.id] = preset === 'operate'
        ? levels.includes('write') ? 'write' : levels.includes('read') ? 'read' : 'none'
        : levels.includes('read') ? 'read' : 'none';
    }
  }
  renderResources();
  updatePresetState(preset === 'custom' && detectPreset() !== 'none' ? 'custom' : detectPreset());
}
function renderResources() {
  const visibleResources = resourceCatalog
    .filter((resource) => availableLevels(resource).length > 1);
  resourceList.classList.toggle('is-empty', visibleResources.length === 0);
  resourceList.setAttribute('aria-busy', 'false');
  if (visibleResources.length === 0) {
    const unsupported = state.scopeResolution.status === 'unsupported';
    resourceList.innerHTML = `
      <div class="resource-empty">
        <div class="resource-empty-mark" aria-hidden="true">!</div>
        <div>
          <strong>${unsupported ? 'No supported OrgX access requested' : 'No OrgX access requested'}</strong>
          <span>${unsupported
            ? 'This client asked for permissions this OrgX server does not recognize. Update the client configuration, then restart the connection.'
            : 'This client sent an empty permission request. Return to the client, enable OrgX access, and start the connection again.'}</span>
        </div>
      </div>`;
    return;
  }
  resourceList.innerHTML = visibleResources
    .map((resource) => {
      const levels = availableLevels(resource);
      const value = state.selected[resource.id] ?? 'none';
      const codes = [resource.read, resource.write]
        .filter((scope) => scope && state.requested.has(scope))
        .map((scope) => `<span class="scope-code">${escapeHtml(scope)}</span>`).join('');
      return `
        <div class="resource-row" data-resource="${resource.id}">
          <div class="resource-line">
            <button class="resource-summary" type="button" aria-expanded="false">
              <span class="chevron" aria-hidden="true">›</span>
              <span class="resource-title">
                <strong>${escapeHtml(resource.label)}</strong>
                <span>${escapeHtml(resource.summary)}</span>
                ${value === 'write' && resource.write === 'agents:write' ? `<span class="budget-notice">${AGENT_BUDGET_NOTICE}</span>` : ''}
              </span>
            </button>
            <div class="level-control" role="group" aria-label="${escapeHtml(resource.label)} access">
              ${levels.map((level) => `<button class="level-button" type="button" data-level="${level}" aria-pressed="${String(value === level)}">${level === 'none' ? 'None' : level === 'read' ? 'Read' : 'Operate'}</button>`).join('')}
            </div>
          </div>
          <div class="resource-details">${escapeHtml(resource.description)}<br />${codes}</div>
        </div>`;
    }).join('');
  resourceList.querySelectorAll('.resource-summary').forEach((button) => {
    button.addEventListener('click', () => {
      const row = button.closest('.resource-row');
      row.classList.toggle('expanded');
      button.setAttribute('aria-expanded', String(row.classList.contains('expanded')));
    });
  });
  resourceList.querySelectorAll('.level-button').forEach((button) => {
    button.addEventListener('click', () => {
      const row = button.closest('.resource-row');
      state.selected[row.dataset.resource] = button.dataset.level;
      configureError.textContent = '';
      renderResources();
      updatePresetState(detectPreset());
    });
  });
  // Keep the hidden review phase synchronized with the current selection
  // so it cannot introduce a new intrinsic height during the transition.
  renderReview();
}
function renderScopeResolution() {
  const notice = document.getElementById('scope-notice');
  const noSupportedScopes = state.scopeResolution.status !== 'ready';
  const usedReadDefault = state.scopeResolution.source === 'server_read_default';
  const usedOperateDefault = state.scopeResolution.source === 'server_operate_default';
  notice.classList.toggle('visible', usedReadDefault || usedOperateDefault || noSupportedScopes);
  notice.classList.toggle('blocked', noSupportedScopes);
  if (noSupportedScopes) {
    notice.innerHTML = '<strong>Nothing can be authorized yet.</strong> No supported OrgX resource permission reached this request.';
  } else if (usedOperateDefault) {
    notice.innerHTML = '<strong>Operate access offered.</strong> This client omitted the optional OAuth scope list. Review the permissions below, or choose Read to connect without changing work. Access is granted only after you authorize.';
  } else if (usedReadDefault) {
    notice.innerHTML = '<strong>Read-only baseline applied.</strong> This client omitted the optional OAuth scope list, so OrgX is offering only the Read permissions shown below. Operate and persistent access remain unavailable.';
  } else {
    notice.textContent = '';
  }
  document.querySelectorAll('[data-preset]').forEach((button) => {
    button.disabled = noSupportedScopes;
  });
  const reviewButton = document.getElementById('review-button');
  reviewButton.disabled = noSupportedScopes;
  reviewButton.textContent = noSupportedScopes ? 'No access to review' : 'Review access';
}
function buildScopeList() {
  const scopes = [];
  for (const resource of resourceCatalog) {
    scopes.push(...scopesForResource(resource, state.selected[resource.id] ?? 'none'));
  }
  if (state.requested.has('offline_access') && document.getElementById('offline-toggle').checked) {
    scopes.push('offline_access');
  }
  return [...new Set(scopes)];
}
function renderReview() {
  const selected = resourceCatalog.filter((resource) => state.selected[resource.id] !== 'none');
  const review = document.getElementById('review-permissions');
  review.innerHTML = selected.map((resource) => {
    const level = state.selected[resource.id];
    const scopes = scopesForResource(resource, level).join(' · ');
    return `<div class="review-permission"><span><strong>${escapeHtml(resource.label)}</strong><br /><span>${escapeHtml(scopes)}</span></span><span class="access-pill ${level === 'write' ? 'operate' : ''}">${level === 'write' ? 'Operate' : 'Read'}</span></div>`;
  }).join('');
  if (state.requested.has('offline_access') && document.getElementById('offline-toggle').checked) {
    review.insertAdjacentHTML('beforeend', '<div class="review-permission"><span><strong>Connection</strong><br /><span>offline_access</span></span><span class="access-pill">Refresh</span></div>');
  }
  const scopes = buildScopeList();
  const readable = selected.find((resource) => resource.read && scopes.includes(resource.read));
  // A new workspace has nothing to read, so the request that works first is
  // one about work the person already has: a draft and what it was made from.
  // The check needs Operate access to initiatives.
  const canPlan = scopes.includes('initiatives:write');
  const canStartAgents = scopes.includes('agents:write');
  const couldPlan = !canPlan && state.requested.has('initiatives:write');
  document.getElementById('first-request').hidden = !readable && !canPlan;
  document.getElementById('first-request-text').textContent = canPlan
    ? 'Use OrgX to check my draft against its source and show me the riskiest claim. Ask me for both.'
    : readable
      ? `Use OrgX to show me one recent item from ${readable.label.toLowerCase()} in my workspace and its source. If there are none, tell me what to provide first.`
      : '';
  const firstRequestNote = document.getElementById('first-request-note');
  firstRequestNote.hidden = !couldPlan;
  firstRequestNote.textContent = couldPlan
    ? canStartAgents
      ? 'To let this client check a draft, choose Edit and set Initiatives to Operate.'
      : 'With Read access this client can look at work but cannot check, plan or start it. To have it check a draft for you, choose Edit and set Initiatives to Operate.'
    : '';
  document.getElementById('first-request-status').textContent = '';
  const writes = selected.filter((resource) => state.selected[resource.id] === 'write');
  const risk = document.getElementById('risk-note');
  risk.hidden = writes.length === 0;
  risk.innerHTML = writes.length
    ? `${escapeHtml(state.client.name)} can change ${escapeHtml(writes.map((resource) => resource.label.toLowerCase()).join(', '))} until you disconnect it. ${canStartAgents ? `<strong>${AGENT_BUDGET_NOTICE}</strong>` : 'OrgX records each change.'}`
    : '';
}
function showStage(stage) {
  const configure = stage === 'configure';
  state.stage = stage;
  const configureStage = document.getElementById('configure-stage');
  const reviewStage = document.getElementById('review-stage');
  configureStage.classList.toggle('active', configure);
  reviewStage.classList.toggle('active', !configure);
  configureStage.setAttribute('aria-hidden', String(!configure));
  reviewStage.setAttribute('aria-hidden', String(configure));
  document.getElementById('progress-configure').classList.toggle('active', configure);
  document.getElementById('progress-configure').classList.toggle('complete', !configure);
  document.getElementById('progress-review').classList.toggle('active', !configure);
  if (!configure) {
    renderReview();
    traceConsent('consent_reviewed');
  }
  document.querySelector('.panel').scrollIntoView({ block: 'start' });
}
async function submitConsent(action) {
  if (state.submitting) return;
  state.submitting = true;
  document.getElementById('form-state-key').value = state.stateKey;
  document.getElementById('form-final-scope').value = buildScopeList().join(' ');
  document.getElementById('form-action').value = action;
  document.getElementById('context-panel').hidden = true;
  document.getElementById('panel').hidden = true;
  const status = document.getElementById('status-panel');
  status.innerHTML = `<div class="status-content"><div class="spinner" aria-hidden="true"></div><h2>${action === 'approve' ? 'Authorizing connection' : 'Returning to your client'}</h2><p>${action === 'approve' ? 'Connecting and taking you back to' : 'Declining this OrgX request and returning you to'} <span id="status-client-name">${escapeHtml(state.client.name)}</span>…</p></div>`;
  status.classList.add('active');
  shell.classList.remove('loading');

  try {
    const form = document.getElementById('consent-form');
    const payload = await fetchConsentJson('/oauth/consent-callback', {
      method: 'POST',
      body: new FormData(form),
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    if (typeof payload.redirect_to !== 'string' || !payload.redirect_to) {
      throw new Error('Authorization completed without a client return address.');
    }
    const redirect = new URL(payload.redirect_to, window.location.origin);
    if (['javascript:', 'data:', 'blob:', 'file:'].includes(redirect.protocol)) {
      throw new Error('The client return address is not safe to open.');
    }
    window.location.assign(redirect.href);
  } catch (error) {
    // The grant may have succeeded even if its response was lost. Do not
    // resubmit automatically or offer a second approval from uncertain state.
    showConsentError('Connection could not be completed', error);
  }
}
function bindEvents() {
  document.querySelectorAll('[data-preset]').forEach((button) => {
    button.addEventListener('click', () => setPreset(button.dataset.preset));
  });
  document.getElementById('review-button').addEventListener('click', () => {
    if (buildScopeList().filter((scope) => scope !== 'offline_access').length === 0) {
      configureError.textContent = 'Choose at least one resource permission to continue.';
      return;
    }
    configureError.textContent = '';
    showStage('review');
  });
  document.getElementById('copy-first-request').addEventListener('click', async () => {
    const prompt = document.getElementById('first-request-text');
    const status = document.getElementById('first-request-status');
    try {
      await navigator.clipboard.writeText(prompt.textContent);
      status.textContent = 'Copied. Paste it in your client after connecting.';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(prompt);
      prompt.focus();
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      status.textContent = 'Select and copy the request to use it in your client.';
    }
  });
  document.getElementById('edit-button').addEventListener('click', () => {
    document.querySelector('.progress').hidden = false;
    showStage('configure');
  });
  document.getElementById('authorize-button').addEventListener('click', () => submitConsent('approve'));
  document.querySelectorAll('[data-action="deny"]').forEach((button) => {
    button.addEventListener('click', () => submitConsent('deny'));
  });
}
async function initialize() {
  state.stateKey = new URLSearchParams(window.location.search).get('state_key') ?? '';
  if (!state.stateKey) throw new Error('Missing authorization session. Restart the connection from your MCP client.');
  const payload = await fetchConsentJson(`/oauth/consent-session?state_key=${encodeURIComponent(state.stateKey)}`, {
    credentials: 'same-origin', cache: 'no-store'
  });
  if (!payload.client?.name || !payload.account?.email) {
    throw new Error('The authorization identity could not be loaded. Restart the connection from your MCP client.');
  }
  if (!Array.isArray(payload.requested_scopes)) {
    throw new Error('The requested permissions could not be loaded. Restart the connection from your MCP client.');
  }
  state.client = payload.client;
  state.account = payload.account;
  state.requested = new Set(payload.requested_scopes);
  state.scopeResolution = payload.scope_resolution ?? {
    source: 'client_request',
    status: payload.requested_scopes.length > 0 ? 'ready' : 'empty'
  };
  // Resolve the closed-registry client signal as soon as identity loads.
  // If the policy is degraded, the fail-closed panel still retains honest
  // context about which client initiated the connection.
  document.getElementById('client-name').textContent = state.client.name;
  renderClientIdentity();
  const policy = payload.authorization_policy;
  if (!policy?.version || !Array.isArray(policy.resources) || policy.resources.length === 0) {
    throw new Error('The authorization policy could not be loaded.');
  }
  capabilityVersion = policy.version;
  resourceCatalog = policy.resources.map((resource) => {
    if (!resource?.id || !resource?.label || !Array.isArray(resource.actions)) {
      throw new Error('The authorization policy contains an invalid resource.');
    }
    const read = resource.actions.find((action) => action.access === 'read');
    const operate = resource.actions.find((action) => action.access === 'operate');
    return {
      id: resource.id,
      label: resource.label,
      summary: resource.description,
      description: resource.actions.map((action) => action.description).join(' '),
      read: read?.scope ?? null,
      write: operate?.scope ?? null
    };
  });
  document.getElementById('redirect-uri').textContent = state.client.redirect_uri;
  document.getElementById('account-email').textContent = state.account.email;
  document.getElementById('review-account-email').textContent = state.account.email;
  const initial = state.account.email.slice(0, 1).toUpperCase();
  document.getElementById('account-initial').textContent = initial;
  document.getElementById('review-account-initial').textContent = initial;
  document.getElementById('authorize-button').textContent = `Authorize ${state.client.name}`;
  document.getElementById('offline-row').classList.toggle('visible', state.requested.has('offline_access'));
  document.getElementById('offline-toggle').checked = state.requested.has('offline_access');
  renderScopeResolution();
  // Open on the access the client asked for: Operate where it requested write
  // scopes, Read otherwise. The preset never adds a scope that was not requested.
  setPreset('operate');
  shell.classList.remove('loading');
  shell.setAttribute('aria-busy', 'false');
  shell.dataset.capabilityVersion = capabilityVersion;
  document.getElementById('context-panel').hidden = false;
  document.getElementById('panel').hidden = false;
  document.getElementById('status-panel').classList.remove('active');
  traceConsent('consent_viewed');
  // One screen for most people: what will be granted, the first request and one
  // button. Edit opens the choices. A list OrgX filled in itself still starts
  // on the choices, where the notice about it is.
  if (state.scopeResolution.source === 'client_request' && state.scopeResolution.status === 'ready'
    && buildScopeList().some((scope) => scope !== 'offline_access')) {
    showStage('review');
    document.querySelector('.progress').hidden = true;
  }
}
async function loadConsent() {
  if (state.loading) return;
  state.loading = true;
  shell.classList.add('loading');
  shell.setAttribute('aria-busy', 'true');
  const status = document.getElementById('status-panel');
  if (status.classList.contains('active')) {
    status.innerHTML = '<div class="status-content"><div class="spinner" aria-hidden="true"></div><h2>Loading OrgX connection</h2><p>Loading the account and requested access…</p></div>';
  }
  try {
    await initialize();
  } catch (error) {
    showConsentError('Connection could not be prepared', error,
      Boolean(state.stateKey) && consentFailureReason(error) !== 'session_expired');
  } finally {
    state.loading = false;
  }
}
bindEvents();
void loadConsent();
