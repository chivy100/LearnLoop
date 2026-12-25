let accessToken = null;
let accessTokenSessionGeneration = 0;

export function getAccessToken() {
  return accessToken;
}

export function setAccessToken(value) {
  accessToken = typeof value === 'string' && value.length > 0 ? value : null;
}

export function getAccessTokenSessionGeneration() {
  return accessTokenSessionGeneration;
}

export function advanceAccessTokenSessionGeneration() {
  accessTokenSessionGeneration += 1;
  return accessTokenSessionGeneration;
}
