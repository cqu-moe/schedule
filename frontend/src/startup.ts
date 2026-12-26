import '@/lib/legacy-cookie'
import { readInitialPage, type InitialPage } from '@/api/initial'

// The same ES module is started by the HTML and imported by main. It runs
// once per document, without storing private responses in a global cache.
let request: Promise<InitialPage> | undefined = readInitialPage(window.location)
// A fast 401 can arrive before React mounts. The provider handles the original
// rejection (including redirects) when it takes ownership of this request.
void request.catch(() => {})

export function takeInitialRequest() {
  const pending = request
  request = undefined
  return pending
}
