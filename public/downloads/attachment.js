// A browser download initiated by a named action. Navigate to an attachment without clicking a control.
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const blob = url.searchParams.get('blob');
  if (!blob || !blob.startsWith('blob:' + self.location.origin + '/')) return;
  event.respondWith((async () => {
    const file = await fetch(blob);
    if (!file.ok) return Response.error();
    const name = url.searchParams.get('name') || 'download';
    return new Response(file.body, {headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/'/g, '%27'),
      'Cache-Control': 'no-store',
    }});
  })());
});
