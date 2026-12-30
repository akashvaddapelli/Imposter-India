import { useEffect, useState } from 'react';
import { categories } from './data/words';

type Page = { type?: string; thumbnail?: { source: string } };
const cache = new Map<string, string>();

const getJson = async (url: string) => (await fetch(url)).json();

/** The picture Wikipedia uses for a word, or '' when it has none. */
async function findPhoto(word: string, category: string): Promise<string> {
  const page = (await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(word)}`)) as Page;
  if (page.type !== 'disambiguation' && page.thumbnail) return page.thumbnail.source;
  // Unclear or missing title: search again with the category as a hint.
  const hint = categories.find(c => c.id === category)?.name ?? '';
  const found = await getJson(`https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrlimit=1&prop=pageimages&pithumbsize=330&gsrsearch=${encodeURIComponent(`${word} ${hint}`)}`);
  const first = Object.values((found.query?.pages ?? {}) as Record<string, Page>)[0];
  return first?.thumbnail?.source ?? '';
}

/** Only ever rendered on cards that show the word, so an imposter's phone asks for nothing. */
export function WordPhoto({ word, category }: { word: string; category: string }) {
  const key = `${category}/${word}`;
  const [found, setFound] = useState<{ key: string; src: string }>({ key, src: cache.get(key) ?? '' });

  useEffect(() => {
    let stopped = false;
    const known = cache.get(key);
    if (known !== undefined) { setFound({ key, src: known }); return; }
    if (typeof fetch !== 'function') return;
    findPhoto(word, category)
      .then(src => { cache.set(key, src); if (!stopped) setFound({ key, src }); })
      .catch(() => undefined); // Offline: the card simply has no photo.
    return () => { stopped = true; };
  }, [key, word, category]);

  return found.key === key && found.src
    ? <img className="word-photo" src={found.src} alt={`Photo of ${word}`} referrerPolicy="no-referrer" />
    : null;
}
