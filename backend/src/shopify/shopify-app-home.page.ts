import { isMyshopifyDomain } from './shopify-domain';
import { REQUITAL_LOGO_HORIZONTAL_LIGHT_SVG } from '../common/brand-logo-svg';

// The embedded App Home: the page Shopify admin loads in its iframe for
// application_url (shopify.app.toml). Served by this API, not by the Next.js
// admin, so the App Bridge script tag is the FIRST script in <head> (App Store
// requirement 2.2.3) and the response headers are fully under our control.
//
// No inline script: the page's logic is /shopify/app/app.js. Every value the
// page shows is written with textContent (never innerHTML), so nothing a store
// or a Requital shop name contains can become markup.

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Content-Security-Policy for the App Home. frame-ancestors is the authenticated
// store's admin plus https://admin.shopify.com (shopify.dev "Set up iframe
// protection"); a request without a valid myshopify `shop` parameter may not be
// framed at all. Scripts only from this origin and Shopify's CDN (App Bridge and
// Polaris).
export function appHomeCsp(shop: unknown): string {
  const frame = isMyshopifyDomain(shop)
    ? `https://${shop} https://admin.shopify.com`
    : "'none'";
  return [
    "default-src 'self'",
    "script-src 'self' https://cdn.shopify.com",
    "style-src 'self' 'unsafe-inline' https://cdn.shopify.com",
    "img-src 'self' data: https://cdn.shopify.com",
    "font-src 'self' data: https://cdn.shopify.com",
    "connect-src 'self' https://*.shopify.com https://*.shopifycloud.com https://*.shopifysvc.com",
    'frame-src https://*.shopify.com',
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    `frame-ancestors ${frame}`,
  ].join('; ');
}

// Requital's logo as a data: URI (img-src allows data:; no extra request and
// no CSP change).
const REQUITAL_LOGO_DATA_URI = `data:image/svg+xml;base64,${Buffer.from(
  REQUITAL_LOGO_HORIZONTAL_LIGHT_SVG,
).toString('base64')}`;

export function renderAppHomeHtml(opts: {
  apiKey: string | null;
  privacyUrl: string;
  supportUrl: string;
}): string {
  const meta = opts.apiKey
    ? `<meta name="shopify-api-key" content="${esc(opts.apiKey)}" />`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
${meta}
<script src="https://cdn.shopify.com/shopifycloud/app-bridge.js"></script>
<script src="https://cdn.shopify.com/shopifycloud/polaris-2.js"></script>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>Requital</title>
<script src="/shopify/app/app.js" defer></script>
</head>
<body>
<s-page heading="Requital" inline-size="small">
  <img src="${REQUITAL_LOGO_DATA_URI}" alt="Requital" width="150" height="40" />
  <div id="state-loading">
    <s-section><s-paragraph>Loading your Requital connection.</s-paragraph></s-section>
  </div>

  <div id="state-error" hidden>
    <s-banner tone="critical" heading="Requital could not load">
      <s-paragraph id="error-text">Something went wrong. Reload the app to try again.</s-paragraph>
    </s-banner>
  </div>

  <div id="state-unavailable" hidden>
    <s-banner tone="warning" heading="Requital for Shopify is not available yet">
      <s-paragraph>Requital is still setting up its Shopify connection. Contact Requital support for help.</s-paragraph>
    </s-banner>
  </div>

  <div id="state-linked" hidden>
    <s-section heading="Connected to Requital">
      <s-stack gap="base">
        <s-paragraph>This Shopify store sends its orders to the Requital shop <s-text type="strong" id="linked-shop"></s-text>.</s-paragraph>
        <s-stack direction="inline" gap="small-200">
          <s-badge id="linked-status" tone="success">Connected</s-badge>
        </s-stack>
        <s-paragraph>Last sync: <span id="linked-last-sync">Not yet</span></s-paragraph>
        <s-paragraph id="linked-import" hidden></s-paragraph>
        <s-banner id="linked-reauth" tone="warning" heading="Requital needs access again" hidden>
          <s-paragraph>New orders still arrive, but Requital cannot mark orders fulfilled in Shopify. Reload this page to reconnect. If this stays, reinstall the app from the Shopify App Store.</s-paragraph>
        </s-banner>
        <s-paragraph>Manage orders, delivery and settings in your Requital dashboard. Delivered orders are marked fulfilled in Shopify automatically.</s-paragraph>
        <s-stack direction="inline" gap="base">
          <s-button id="linked-dashboard" variant="primary" target="_blank">Open Requital dashboard</s-button>
        </s-stack>
      </s-stack>
    </s-section>
    <s-section heading="Recent orders from this store">
      <s-paragraph id="orders-loading">Loading orders.</s-paragraph>
      <s-paragraph id="orders-empty" hidden>No orders from this store have reached Requital yet. New Shopify orders appear here within a minute.</s-paragraph>
      <s-paragraph id="orders-failed" hidden>The order list could not be loaded. Reload the app to try again.</s-paragraph>
      <s-table id="orders-table" hidden>
        <s-table-header-row>
          <s-table-header>Shopify order</s-table-header>
          <s-table-header>Requital order</s-table-header>
          <s-table-header>Date</s-table-header>
          <s-table-header>Total</s-table-header>
          <s-table-header>Requital status</s-table-header>
          <s-table-header>Sync to Shopify</s-table-header>
          <s-table-header></s-table-header>
        </s-table-header-row>
        <s-table-body id="orders-body"></s-table-body>
      </s-table>
    </s-section>
  </div>

  <div id="state-unlinked" hidden>
    <s-section heading="Link this store to your Requital shop">
      <s-stack gap="base">
        <s-paragraph>Requital brings your Shopify orders into your Requital dashboard for preparation and delivery, and marks them fulfilled in Shopify when they are delivered. This store is not linked to a Requital shop yet.</s-paragraph>
        <s-ordered-list>
          <s-list-item>Sign in to Requital as an admin of your shop.</s-list-item>
          <s-list-item>Open Integrations, Sales channels, and click Get link code in the Shopify card.</s-list-item>
          <s-list-item>Enter the code below. It works once and expires after 15 minutes.</s-list-item>
        </s-ordered-list>
        <s-stack direction="inline" gap="base">
          <s-button id="unlinked-login" target="_blank">Sign in to Requital</s-button>
          <s-button id="unlinked-signup" variant="tertiary" target="_blank">Create a Requital account</s-button>
        </s-stack>
        <form id="link-form" novalidate>
          <s-stack gap="base">
            <s-text-field id="link-code" label="Link code" name="code" placeholder="ABCDE-FGHJK" autocomplete="off" maxlength="20"></s-text-field>
            <s-banner id="link-error" tone="critical" hidden><s-paragraph id="link-error-text"></s-paragraph></s-banner>
            <s-stack direction="inline" gap="base">
              <s-button id="link-submit" variant="primary" type="submit">Link store</s-button>
            </s-stack>
          </s-stack>
        </form>
      </s-stack>
    </s-section>
  </div>

  <s-section>
    <s-paragraph>
      <s-link href="${esc(opts.privacyUrl)}" target="_blank">Privacy policy</s-link>
      <span> · </span>
      <s-link href="${esc(opts.supportUrl)}" target="_blank">Support</s-link>
    </s-paragraph>
  </s-section>
</s-page>
</body>
</html>
`;
}

// The page logic. Plain ES2017 in an IIFE, no build step. Every backend call
// sends a fresh App Bridge ID token (they expire after a minute, so one is never
// cached); a 401 with X-Shopify-Retry-Invalid-Session-Request makes App Bridge
// refresh the token and retry once.
export const APP_HOME_JS = `(function () {
  'use strict';
  var STATES = ['loading', 'error', 'unavailable', 'linked', 'unlinked'];
  function el(id) { return document.getElementById(id); }
  function show(name) {
    STATES.forEach(function (s) { var n = el('state-' + s); if (n) n.hidden = s !== name; });
  }
  function fail(message) {
    el('error-text').textContent = message || 'Something went wrong. Reload the app to try again.';
    show('error');
  }
  function when(value) {
    if (!value) return 'Not yet';
    var d = new Date(value);
    return isNaN(d.getTime()) ? 'Not yet' : d.toLocaleString();
  }
  function call(path, init) {
    if (!window.shopify || typeof window.shopify.idToken !== 'function') {
      return Promise.reject(new Error('Open Requital from your Shopify admin.'));
    }
    return window.shopify.idToken().then(function (token) {
      var headers = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
      if (init && init.body) headers['Content-Type'] = 'application/json';
      return fetch(path, { method: (init && init.method) || 'GET', headers: headers, body: init && init.body, credentials: 'omit' });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) { return { status: res.status, body: body }; });
    });
  }
  function message(body, fallback) {
    var m = body && body.message;
    if (Array.isArray(m)) m = m[0];
    return typeof m === 'string' && m.length < 300 ? m : fallback;
  }
  var STATUS_LABEL = {
    pending: 'New', confirmed: 'Confirmed', preparing: 'Preparing',
    out_for_delivery: 'Out for delivery', delivered: 'Delivered',
    cancelled: 'Cancelled'
  };
  var SYNC_LABEL = { synced: ['Synced', 'success'], pending: ['Syncing', 'info'], not_synced: ['Not synced to Shopify', 'critical'], none: ['Nothing to sync yet', 'neutral'] };
  function cell(content) {
    var c = document.createElement('s-table-cell');
    if (typeof content === 'string') c.textContent = content; else c.appendChild(content);
    return c;
  }
  function money(total, currency) {
    var n = Number(total);
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency }).format(n); }
    catch (e) { return String(total) + ' ' + String(currency); }
  }
  function renderOrders(orders) {
    el('orders-loading').hidden = true;
    var body = el('orders-body');
    while (body.firstChild) body.removeChild(body.firstChild);
    if (!orders.length) { el('orders-empty').hidden = false; el('orders-table').hidden = true; return; }
    el('orders-empty').hidden = true;
    orders.forEach(function (o) {
      var row = document.createElement('s-table-row');
      row.appendChild(cell(o.shopifyOrderName || '-'));
      row.appendChild(cell(o.requitalOrderNumber == null ? '-' : '#' + o.requitalOrderNumber));
      row.appendChild(cell(when(o.createdAt)));
      row.appendChild(cell(money(o.total, o.currency)));
      row.appendChild(cell(STATUS_LABEL[o.status] || String(o.status)));
      var s = SYNC_LABEL[o.syncStatus] || SYNC_LABEL.none;
      var badge = document.createElement('s-badge');
      badge.setAttribute('tone', s[1]);
      badge.textContent = s[0];
      row.appendChild(cell(badge));
      var open = document.createElement('s-link');
      open.setAttribute('href', o.openUrl);
      open.setAttribute('target', '_blank');
      open.textContent = 'Open in Requital';
      row.appendChild(cell(open));
      body.appendChild(row);
    });
    el('orders-table').hidden = false;
  }
  function loadOrders() {
    call('/shopify/app/orders').then(function (r) {
      if (r.status === 200 && r.body && Array.isArray(r.body.orders)) renderOrders(r.body.orders);
      else { el('orders-loading').hidden = true; el('orders-failed').hidden = false; }
    }).catch(function () { el('orders-loading').hidden = true; el('orders-failed').hidden = false; });
  }
  function render(state) {
    if (state.linked) {
      el('linked-shop').textContent = state.requitalShopName || 'your shop';
      var status = state.store && state.store.status;
      var badge = el('linked-status');
      if (status === 'needs_reauth') { badge.textContent = 'Needs access'; badge.setAttribute('tone', 'warning'); el('linked-reauth').hidden = false; }
      else { badge.textContent = 'Connected'; badge.setAttribute('tone', 'success'); el('linked-reauth').hidden = true; }
      el('linked-last-sync').textContent = when(state.store && state.store.lastSyncAt);
      var b = state.store && state.store.backfill;
      var imp = el('linked-import');
      if (b && b.status === 'running') { imp.textContent = 'Importing your orders from the last 60 days: ' + (b.imported || 0) + ' imported so far.'; imp.hidden = false; }
      else { imp.hidden = true; }
      el('linked-dashboard').setAttribute('href', state.dashboardUrl);
      show('linked');
      loadOrders();
    } else {
      el('unlinked-login').setAttribute('href', state.loginUrl);
      el('unlinked-signup').setAttribute('href', state.signupUrl);
      show('unlinked');
    }
  }
  function load() {
    call('/shopify/app/state').then(function (r) {
      if (r.status === 200) render(r.body);
      else if (r.status === 503) show('unavailable');
      else fail(message(r.body, 'Requital could not load your connection. Reload the app to try again.'));
    }).catch(function (e) { fail(e && e.message); });
  }
  function link(ev) {
    if (ev) ev.preventDefault();
    var field = el('link-code');
    var code = (field && field.value ? String(field.value) : '').trim();
    var errBox = el('link-error');
    errBox.hidden = true;
    if (!code) { el('link-error-text').textContent = 'Enter the link code from Requital.'; errBox.hidden = false; return; }
    var btn = el('link-submit');
    btn.setAttribute('loading', '');
    call('/shopify/app/link', { method: 'POST', body: JSON.stringify({ code: code }) }).then(function (r) {
      btn.removeAttribute('loading');
      if (r.status === 200 || r.status === 201) {
        if (window.shopify && window.shopify.toast) window.shopify.toast.show('Store linked to Requital');
        render(r.body);
      } else {
        el('link-error-text').textContent = message(r.body, 'Requital could not link this store. Try again.');
        errBox.hidden = false;
      }
    }).catch(function (e) {
      btn.removeAttribute('loading');
      el('link-error-text').textContent = (e && e.message) || 'Requital could not link this store. Try again.';
      errBox.hidden = false;
    });
  }
  document.addEventListener('DOMContentLoaded', function () {
    el('link-form').addEventListener('submit', link);
    el('link-submit').addEventListener('click', link);
    load();
  });
})();
`;
