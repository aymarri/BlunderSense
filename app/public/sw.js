// Keeps a copy of the app on the device, so that it opens without a connection.
//
// The first page always comes from the network when there is one, and it names all other files of its
// version. So a copy is never used while something newer can be reached.

const COPY = "blundersense";
/** After this long without an answer, the copy has to do. */
const PATIENCE = 4000;

/** Servers add headers that make a copy count for one kind of request only. These files never differ. */
const kept = (key) => caches.match(key, { ignoreVary: true });

const home = () => new Request(self.registration.scope);

/** Files whose address changes with what is in them. */
const forGood = ({ pathname, search }) => search.startsWith("?v=") || pathname.includes("/assets/");

async function fetched(request, key = request) {
  const answer = await fetch(request);
  if (answer.ok) await (await caches.open(COPY)).put(key, answer.clone());
  return answer;
}

async function fromCopy(request) {
  return (await kept(request)) ?? fetched(request);
}

async function fromNetwork(request, key) {
  const answer = fetched(new Request(request.url, { cache: "no-cache" }), key);
  const copy = await kept(key);
  if (!copy) return answer;
  const late = new Promise((done) => setTimeout(done, PATIENCE, copy));
  return Promise.race([answer.catch(() => copy), late]);
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const ours = request.url.startsWith(self.registration.scope);
  if (request.method !== "GET" || !ours || url.pathname.endsWith("/files.json")) return;
  if (forGood(url)) return event.respondWith(fromCopy(request));
  event.respondWith(fromNetwork(request, request.mode === "navigate" ? home() : request));
});

/** The page sends the files of the newest version. The ones that are missing are fetched, then the ones
 * of older versions are deleted. */
async function stock(files) {
  const wanted = new Set(files.map((file) => new URL(file, self.registration.scope).href));
  for (const url of wanted) {
    if (!(await kept(url))) await fetched(new Request(url));
  }
  await fetched(new Request(home().url, { cache: "no-cache" }), home());
  const copy = await caches.open(COPY);
  for (const { url } of await copy.keys()) {
    if (forGood(new URL(url)) && !wanted.has(url)) await copy.delete(url);
  }
}

self.addEventListener("message", (event) => {
  // It goes on with the next report when the connection breaks.
  if (Array.isArray(event.data)) event.waitUntil(stock(event.data).catch(() => {}));
});
