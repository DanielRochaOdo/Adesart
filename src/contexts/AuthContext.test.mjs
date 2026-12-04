import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('./AuthContext.tsx', import.meta.url), 'utf8');
const session = (id) => ({ user: { id }, access_token: `local-test-${id}` });
const profile = (id, extra = {}) => ({ id, role: 'VENDEDOR', is_active: true, updated_at: 'initial', ...extra });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function createHarness(providerSource = source, initialSession = session('a')) {
  const callbacks = new Set();
  const requests = [];
  const errors = [];
  let state;
  let mounts = 0;
  let unmounts = 0;
  let renderer;
  let passwordRequest;
  const emit = (event, nextSession) => callbacks.forEach(callback => callback(event, nextSession));
  const supabase = {
    from(table) {
      assert.equal(table, 'profiles');
      return { select: () => ({ eq: (_column, id) => ({ maybeSingle: () => {
        const request = { id, ...deferred() };
        requests.push(request);
        return request.promise;
      } }) }) };
    },
    auth: {
      getSession: async () => ({ data: { session: initialSession }, error: null }),
      onAuthStateChange(callback) {
        callbacks.add(callback);
        return { data: { subscription: { unsubscribe: () => callbacks.delete(callback) } } };
      },
      signOut: async () => { emit('SIGNED_OUT', null); return { error: null }; },
      signInWithPassword: () => {
        passwordRequest = deferred();
        return passwordRequest.promise;
      },
    },
  };
  const output = ts.transpileModule(providerSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(output, {
    module, exports: module.exports,
    require: (name) => name === '../lib/supabase'
      ? { supabase, setRememberConnectedPreference() {} }
      : require(name),
    console: { error: (...args) => errors.push(args), warn: (...args) => errors.push(args) },
  });
  const { AuthProvider, useAuth } = module.exports;

  function AttachmentForm() {
    const [file, setFile] = React.useState(null);
    React.useEffect(() => {
      mounts += 1;
      return () => { unmounts += 1; };
    }, []);
    return React.createElement('input', {
      type: 'file', retainedFile: file,
      onChange: (event) => setFile(event.target.files[0]),
    });
  }
  function RouteGate() {
    state = useAuth();
    if (state.loading) return React.createElement('span', null, 'Carregando');
    if (!state.user || !state.profile || state.profile.is_active === false) return null;
    return React.createElement(AttachmentForm);
  }
  return {
    requests, errors, emit,
    get state() { return state; },
    get mounts() { return mounts; },
    get unmounts() { return unmounts; },
    get passwordRequest() { return passwordRequest; },
    get input() { return renderer.root.findByType('input'); },
    async mount() {
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(AuthProvider, null, React.createElement(RouteGate)));
      });
    },
    async authenticate() {
      await this.mount();
      await act(async () => requests[0].resolve({ data: profile('a'), error: null }));
      assert.equal(state.user.id, 'a');
      assert.equal(mounts, 1);
    },
    async close() { if (renderer) await act(async () => renderer.unmount()); },
  };
}

async function cameraReturnScenario(providerSource) {
  const harness = createHarness(providerSource);
  try {
    await harness.authenticate();
    const photo = new File(['local-camera-bytes'], 'foto.jpg', { type: 'image/jpeg' });
    await act(async () => harness.input.props.onChange({ target: { files: [photo] } }));
    await act(async () => harness.emit('SIGNED_IN', session('a')));
    assert.equal(harness.state.loading, false, 'same-session revalidation must keep the route mounted');
    assert.equal(harness.mounts, 1);
    assert.equal(harness.unmounts, 0);
    assert.equal(harness.input.props.retainedFile, photo);
    const cameraResult = new File(['new-camera-bytes'], 'nova-foto.jpg', { type: 'image/jpeg' });
    await act(async () => harness.input.props.onChange({ target: { files: [cameraResult] } }));
    assert.equal(harness.input.props.retainedFile, cameraResult, 'the picker result can arrive while profile validation is pending');
    assert.equal(harness.requests.length, 2, 'profile permissions are still revalidated');
    await act(async () => harness.requests[1].resolve({ data: profile('a', { role: 'GERENTE', updated_at: 'changed' }), error: null }));
    assert.equal(harness.state.profile.role, 'GERENTE');
    assert.equal(harness.mounts, 1);
    assert.equal(harness.input.props.retainedFile, cameraResult);
  } finally {
    await harness.close();
  }
}

test('returning from the camera revalidates the same session without losing the selected file', async () => {
  await cameraReturnScenario(source);
});

test('a delayed profile response cannot restore the session after sign-out', async () => {
  const harness = createHarness();
  try {
    await harness.authenticate();
    await act(async () => harness.emit('SIGNED_IN', session('a')));
    const pending = harness.requests[1];
    await act(async () => harness.emit('SIGNED_OUT', null));
    assert.equal(harness.state.user, null);
    await act(async () => pending.resolve({ data: profile('a'), error: null }));
    assert.equal(harness.state.user, null);
    assert.equal(harness.state.profile, null);
    assert.equal(harness.state.loading, false);
    assert.equal(harness.mounts, 1);
  } finally { await harness.close(); }
});

test('switching accounts blocks the route and ignores the previous account response', async () => {
  const harness = createHarness();
  try {
    await harness.authenticate();
    await act(async () => harness.emit('SIGNED_IN', session('a')));
    const oldRequest = harness.requests[1];
    await act(async () => harness.emit('SIGNED_IN', session('b')));
    assert.equal(harness.state.loading, true);
    assert.equal(harness.state.user, null);
    assert.equal(harness.unmounts, 1);
    await act(async () => harness.state.refreshProfile());
    assert.equal(harness.requests.length, 3, 'refresh during a switch must not restart the old account lookup');
    await act(async () => oldRequest.resolve({ data: profile('a'), error: null }));
    assert.equal(harness.state.loading, true);
    await act(async () => harness.requests[2].resolve({ data: profile('b'), error: null }));
    assert.equal(harness.state.user.id, 'b');
    assert.equal(harness.state.profile.id, 'b');
    assert.equal(harness.state.loading, false);
  } finally { await harness.close(); }
});

test('same-session profile revocation and session expiration still block access', async () => {
  const harness = createHarness();
  try {
    await harness.authenticate();
    await act(async () => harness.emit('SIGNED_IN', session('a')));
    await act(async () => harness.requests[1].resolve({ data: profile('a', { is_active: false }), error: null }));
    assert.equal(harness.state.profile.is_active, false);
    assert.equal(harness.unmounts, 1);
    await act(async () => harness.emit('TOKEN_REFRESHED', null));
    assert.equal(harness.state.user, null);
    assert.equal(harness.state.profile, null);
  } finally { await harness.close(); }
});

test('manual profile refresh cannot resurrect a user after sign-out', async () => {
  const harness = createHarness();
  try {
    await harness.authenticate();
    let pendingRefresh;
    await act(async () => { pendingRefresh = harness.state.refreshProfile(); });
    await act(async () => harness.emit('SIGNED_OUT', null));
    await act(async () => {
      harness.requests[1].resolve({ data: profile('a'), error: null });
      await pendingRefresh;
    });
    assert.equal(harness.state.user, null);
    assert.equal(harness.mounts, 1);
  } finally { await harness.close(); }
});

test('a late password response cannot restore a signed-out session', async () => {
  const harness = createHarness(source, null);
  try {
    await harness.mount();
    let login;
    await act(async () => { login = harness.state.signIn('local@example.test', 'local-only', false); });
    await act(async () => harness.emit('SIGNED_OUT', null));
    await act(async () => {
      harness.passwordRequest.resolve({ data: { user: session('a').user, session: session('a') }, error: null });
      await login;
    });
    assert.equal(harness.state.user, null);
    assert.equal(harness.state.loading, false);
    assert.equal(harness.requests.length, 0);
  } finally { await harness.close(); }
});

test('password sign-in keeps the route blocked until its auth event validates the profile', async () => {
  const harness = createHarness(source, null);
  try {
    await harness.mount();
    let login;
    let settled = false;
    await act(async () => {
      login = harness.state.signIn('local@example.test', 'local-only', false);
      void login.then(() => { settled = true; });
    });
    await act(async () => {
      harness.emit('SIGNED_IN', session('a'));
      harness.passwordRequest.resolve({ data: { user: session('a').user, session: session('a') }, error: null });
    });
    assert.equal(settled, false, 'explicit sign-in waits for the event profile validation');
    assert.equal(harness.state.loading, true);
    assert.equal(harness.mounts, 0);
    assert.equal(harness.requests.length, 1, 'the auth event owns one profile lookup');
    await act(async () => {
      harness.requests[0].resolve({ data: profile('a'), error: null });
      await login;
    });
    assert.equal(settled, true);
    assert.equal(harness.state.loading, false);
    assert.equal(harness.state.user.id, 'a');
    assert.equal(harness.mounts, 1);
  } finally { await harness.close(); }
});

test('password sign-in rejects a missing profile even when SIGNED_IN arrives first', async () => {
  const harness = createHarness(source, null);
  try {
    await harness.mount();
    let login;
    await act(async () => { login = harness.state.signIn('local@example.test', 'local-only', false); });
    const rejection = assert.rejects(login, /Profile not found for authenticated user/);
    await act(async () => {
      harness.emit('SIGNED_IN', session('a'));
      harness.passwordRequest.resolve({ data: { user: session('a').user, session: session('a') }, error: null });
    });
    await act(async () => {
      harness.requests[0].resolve({ data: null, error: null });
      await rejection;
    });
    assert.equal(harness.state.user, null);
    assert.equal(harness.state.loading, false);
    assert.equal(harness.requests.length, 1);
    assert.equal(harness.mounts, 0);
  } finally { await harness.close(); }
});

test('password errors remain observable and release the initial loading state', async () => {
  const harness = createHarness(source, null);
  try {
    await harness.mount();
    let login;
    await act(async () => { login = harness.state.signIn('local@example.test', 'local-only', false); });
    const expected = new Error('Invalid credentials');
    await act(async () => {
      const rejection = assert.rejects(login, /Invalid credentials/);
      harness.passwordRequest.resolve({ data: { user: null, session: null }, error: expected });
      await rejection;
    });
    assert.equal(harness.state.loading, false);
    assert.equal(harness.state.user, null);
    assert.equal(harness.mounts, 0);
  } finally { await harness.close(); }
});

test('a profile failure completed before the password response still rejects explicit login', async () => {
  const harness = createHarness(source, null);
  try {
    await harness.mount();
    let login;
    await act(async () => { login = harness.state.signIn('local@example.test', 'local-only', false); });
    const rejection = assert.rejects(login, /Profile not found for authenticated user/);
    await act(async () => harness.emit('SIGNED_IN', session('a')));
    await act(async () => harness.requests[0].resolve({ data: null, error: { message: 'Profile lookup failed' } }));
    assert.equal(harness.state.user, null);
    await act(async () => {
      harness.passwordRequest.resolve({ data: { user: session('a').user, session: session('a') }, error: null });
      await rejection;
    });
    assert.equal(harness.state.loading, false);
    assert.equal(harness.requests.length, 1);
    assert.equal(harness.errors.length, 1);
  } finally { await harness.close(); }
});
