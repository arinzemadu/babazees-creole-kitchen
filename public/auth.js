export const authState = {
  signedIn: false,
  profile: null,
  idToken: null
};

function parseJwt (token) {
  const base64Url = token.split('.')[1];
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const jsonPayload = decodeURIComponent(atob(base64).split('').map(c =>
    '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)
  ).join(''));
  return JSON.parse(jsonPayload);
}

window.onGoogleSignIn = async (response) => {
  try {
    const verify = await fetch('/api/verify-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: response.credential })
    }).then(r => r.json());

    if (!verify?.ok) throw new Error('Google verification failed');

    const payload = parseJwt(response.credential);
    authState.signedIn = true;
    authState.profile = {
      name: verify.user?.name || payload.name,
      email: verify.user?.email || payload.email,
      picture: verify.user?.picture || payload.picture
    };
    authState.idToken = response.credential;

    document.dispatchEvent(new CustomEvent('auth:changed', { detail: authState }));
  } catch (e) {
    console.error('Google sign-in error', e);
    alert('Google sign-in failed. Please try again.');
  }
};

export function signOutClientOnly(){
  authState.signedIn = false;
  authState.profile = null;
  authState.idToken = null;
  document.dispatchEvent(new CustomEvent('auth:changed', { detail: authState }));
}
