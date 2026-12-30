import type { WordRow } from '../types';
import { agriculture } from './agriculture.js';
import { animals } from './animals.js';
import { arts } from './arts.js';
import { celebrities } from './celebrities.js';
import { epics } from './epics.js';
import { family } from './family.js';
import { festivals } from './festivals.js';
import { food } from './food.js';
import { gods } from './gods.js';
import { history } from './history.js';
import { landmarks } from './landmarks.js';
import { movies } from './movies.js';
import { mythic } from './mythic.js';
import { objects } from './objects.js';
import { places } from './places.js';
import { professions } from './professions.js';
import { science } from './science.js';
import { sports } from './sports.js';
import { transport } from './transport.js';

/** One file per category. The key must match a category id in ../words.ts. */
export const bank: Record<string, WordRow[]> = {
  movies, celebrities, family, places, food, epics, gods, mythic, agriculture, objects,
  animals, history, sports, festivals, professions, arts, transport, science, landmarks,
};
