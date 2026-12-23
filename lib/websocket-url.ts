// Keep the public Markdown independent of deployment overrides.
export function webSocketUrl(apiUrl: string) {
  return apiUrl.replace(/^http/, 'ws').replace(/\/api$/, '');
}
