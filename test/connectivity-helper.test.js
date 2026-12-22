'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  classifyNetworkFailure,
  buildLoadFailureHtml,
  isSslCertificateError
} = require('../src/connectivity-helper');

// escapeHtml, extractHostname and formatCodeLabel are not exported, so they are
// checked through buildLoadFailureHtml, failure.host and failure.codeLabel.

test('buildLoadFailureHtml escapes HTML special characters and handles missing fields', () => {
  const html = buildLoadFailureHtml({
    retryUrl: 'https://example.com/?a=1&b="2"',
    failure: { title: '<b>Tom & Jerry\'s</b>', message: null, codeLabel: undefined, host: '' }
  });
  assert.match(html, /<h1>&lt;b&gt;Tom &amp; Jerry&#39;s&lt;\/b&gt;<\/h1>/);
  assert.match(html, /href="https:\/\/example\.com\/\?a=1&amp;b=&quot;2&quot;"/);
  assert.match(html, /<p>Check your internet connection and try again\.<\/p>/);
  assert.doesNotMatch(html, /class="meta"/);
  assert.doesNotMatch(html, /undefined|null/);
});

test('buildLoadFailureHtml falls back to a reload button without a retry URL', () => {
  const html = buildLoadFailureHtml({ providerName: 'Claude' });
  assert.match(html, /<button class="btn" type="button" onclick="location.reload\(\)">Try again<\/button>/);
  assert.match(html, /<h1>Can&#39;t open Claude right now<\/h1>/);
});

test('failure host comes from valid URLs and is empty for empty or invalid ones', () => {
  assert.equal(classifyNetworkFailure({ url: 'https://claude.ai/new?x=1', errorCode: -102 }).host, 'claude.ai');
  assert.equal(classifyNetworkFailure({ url: '', errorCode: -102 }).host, '');
  assert.equal(classifyNetworkFailure({ url: 'not a url', errorCode: -102 }).host, '');
  assert.equal(
    classifyNetworkFailure({ providerName: '', url: 'https://chatgpt.com/', errorCode: -102 }).title,
    "Can't connect to chatgpt.com"
  );
});

test('isSslCertificateError matches certificate and SSL codes and descriptions', () => {
  assert.equal(isSslCertificateError(-200), true);
  assert.equal(isSslCertificateError(-202), true);
  assert.equal(isSslCertificateError(-299), true);
  assert.equal(isSslCertificateError('-201'), true);
  assert.equal(isSslCertificateError(-107), true);
  assert.equal(isSslCertificateError(-113), true);
  assert.equal(isSslCertificateError(-501), true);
  assert.equal(isSslCertificateError(0, 'net::ERR_CERT_DATE_INVALID'), true);
  assert.equal(isSslCertificateError(0, 'err_ssl_protocol_error'), true);
  assert.equal(isSslCertificateError(0, 'ERR_INSECURE_RESPONSE'), true);

  assert.equal(isSslCertificateError(-199), false);
  assert.equal(isSslCertificateError(-300), false);
  assert.equal(isSslCertificateError(-102, 'ERR_CONNECTION_REFUSED'), false);
  assert.equal(isSslCertificateError(undefined, null), false);
});

test('codeLabel combines the description and code, or falls back', () => {
  assert.equal(
    classifyNetworkFailure({ errorCode: -102, errorDescription: ' ERR_CONNECTION_REFUSED ' }).codeLabel,
    'ERR_CONNECTION_REFUSED (-102)'
  );
  assert.equal(classifyNetworkFailure({ errorCode: -102 }).codeLabel, 'Error -102');
  assert.equal(classifyNetworkFailure({ errorDescription: 'ERR_CONNECTION_RESET' }).codeLabel, 'ERR_CONNECTION_RESET');
  assert.equal(classifyNetworkFailure({}).codeLabel, 'Network error');
  assert.equal(classifyNetworkFailure({ isCrash: true, errorCode: -102 }).codeLabel, 'Renderer stopped');
});

test('classifyNetworkFailure ignores ERR_ABORTED only for plain load failures', () => {
  assert.deepEqual(classifyNetworkFailure({ errorCode: -3 }), { ignored: true });
  assert.deepEqual(classifyNetworkFailure({ errorCode: '-3' }), { ignored: true });
  assert.equal(classifyNetworkFailure({ errorCode: -3, isTimeout: true }).kind, 'timeout');
  assert.equal(classifyNetworkFailure({ errorCode: -3, isCrash: true }).kind, 'crash');
  assert.equal(classifyNetworkFailure({ errorCode: -3, isBlankRender: true }).kind, 'blank-page');
});

test('classifyNetworkFailure reports crashes and blank renders before error codes', () => {
  const crash = classifyNetworkFailure({ providerName: 'Gemini', errorCode: -106, isCrash: true, online: false });
  assert.equal(crash.kind, 'crash');
  assert.equal(crash.title, 'Gemini stopped unexpectedly');
  assert.equal(crash.retryable, true);

  const blank = classifyNetworkFailure({ providerName: 'Gemini', isBlankRender: true });
  assert.equal(blank.kind, 'blank-page');
  assert.equal(blank.title, 'Gemini loaded a blank page');
  assert.equal(blank.codeLabel, 'Incomplete load');

  const blankOffline = classifyNetworkFailure({ isBlankRender: true, online: false });
  assert.equal(blankOffline.kind, 'offline');
  assert.equal(blankOffline.codeLabel, 'Offline');
});

test('classifyNetworkFailure maps codes and descriptions to each kind', () => {
  const cases = [
    [{ online: false }, 'offline'],
    [{ errorCode: -106 }, 'offline'],
    [{ errorCode: -331 }, 'offline'],
    [{ errorDescription: 'ERR_INTERNET_DISCONNECTED' }, 'offline'],
    [{ errorCode: -105 }, 'dns'],
    [{ errorCode: -137 }, 'dns'],
    [{ errorDescription: 'ERR_NAME_RESOLUTION_FAILED' }, 'dns'],
    [{ isTimeout: true }, 'timeout'],
    [{ errorCode: -118 }, 'timeout'],
    [{ errorCode: -7 }, 'timeout'],
    [{ errorDescription: 'ERR_CONNECTION_TIMED_OUT' }, 'timeout'],
    [{ errorCode: -130 }, 'proxy'],
    [{ errorCode: -127 }, 'proxy'],
    [{ errorCode: -136 }, 'proxy'],
    [{ errorDescription: 'ERR_PAC_NOT_IN_DHCP' }, 'proxy'],
    [{ errorCode: -202 }, 'ssl'],
    [{ errorCode: -107 }, 'ssl'],
    [{ errorDescription: 'ERR_CERT_COMMON_NAME_INVALID' }, 'ssl'],
    [{ errorCode: -21 }, 'connection'],
    [{ errorCode: -101 }, 'connection'],
    [{ errorCode: -109 }, 'connection'],
    [{ errorCode: -324 }, 'connection'],
    [{ errorDescription: 'ERR_ADDRESS_UNREACHABLE' }, 'connection'],
    [{ errorCode: -2, errorDescription: 'ERR_FAILED' }, 'network']
  ];
  for (const [input, kind] of cases) {
    const result = classifyNetworkFailure(input);
    assert.equal(result.kind, kind, JSON.stringify(input));
    assert.equal(result.ignored, false);
    assert.equal(result.retryable, true);
  }
});

test('classifyNetworkFailure builds titles and messages from the target', () => {
  const dns = classifyNetworkFailure({ providerName: 'Claude', url: 'https://claude.ai/', errorCode: -105 });
  assert.equal(dns.title, "Can't find Claude");
  assert.match(dns.message, /\(claude\.ai\)/);
  assert.equal(dns.codeLabel, 'Error -105');

  const popup = classifyNetworkFailure({ providerName: 'Claude', isPopup: true, errorCode: -101 });
  assert.equal(popup.title, "Can't connect to Google sign-in");

  assert.equal(classifyNetworkFailure({ providerName: '', errorCode: -130 }).message,
    'Could not reach this site through your configured proxy. Check your system proxy or VPN settings.');
});
