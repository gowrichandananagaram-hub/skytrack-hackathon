// common.js — helpers shared by the passenger page and the staff portal

const API = {
  token() {
    return localStorage.getItem('skytrack_token') || '';
  },
  async call(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.token() },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  },
  get(url) { return this.call('GET', url); },
  post(url, body) { return this.call('POST', url, body); },
  put(url, body) { return this.call('PUT', url, body); },
  del(url) { return this.call('DELETE', url); },
};

// Escapes text before putting it into HTML (prevents broken or unsafe markup)
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Draws a CODE128 barcode into every <svg class="barcode" data-value="..."> inside root
function drawBarcodes(root = document) {
  root.querySelectorAll('svg.barcode').forEach(svg => {
    try {
      JsBarcode(svg, svg.dataset.value, { format: 'CODE128', height: 50, width: 1.6, displayValue: true });
    } catch (e) {
      svg.outerHTML = '<span>Barcode error</span>';
    }
  });
}
