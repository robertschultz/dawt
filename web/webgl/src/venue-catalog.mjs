import { buildBurningMan, buildRedRocks, buildCoachella } from './new-venues/desert.mjs';
import { buildTomorrowland, buildSphere } from './new-venues/headliners.mjs';
import { buildOutsideLands, buildPalaceOfFineArts, buildPaintedLadies } from './new-venues/san-francisco.mjs';

export const DEFAULT_VENUE = 0;

const model = (id, title, asset, color, density = .037) => ({id, title, asset, color, density, floorTint:.66});
const studio = (id, title, color) => ({id, title, color, density:.037, floorTint:.9});
const custom = (id, title, build, color, floor, density) => ({id, title, build, color, floor, density});

export const venueCatalog = [
  model(0,'Warehouse','venue-warehouse',0x191f29),
  model(1,'Sundown Festival','venue-festival',0x76524e,.026),
  model(3,'Boiler Room','venue-boiler-room',0x25262c),
  model(4,'City Rooftop','venue-rooftop',0x595773),
  model(5,'Desert Outpost','venue-desert',0x896052),
  model(7,'Ocean Pier','venue-pier',0x4c6878),
  model(8,'Listening Room','venue-listening',0x4d3e36),
  model(9,'Observatory','venue-observatory',0x111e33),
  model(11,'Tunnel · New York City','venue-tunnel',0x2a2943),
  model(12,'Public Works · San Francisco','venue-public-works',0x423038),
  model(13,'Golden Gate Waterfront · San Francisco','venue-san-francisco',0x557586),
  model(14,'Downtown Rooftop · Los Angeles','venue-los-angeles',0x5b5e7e),
  custom(23,'Burning Man · Black Rock City',buildBurningMan,0x6d5661,0x88736e,.016),
  custom(24,'Red Rocks Amphitheatre',buildRedRocks,0x815b55,0x65463d,.017),
  custom(25,'Coachella · Indio',buildCoachella,0x61526b,0x363344,.016),
  custom(26,'Outside Lands · Golden Gate Park',buildOutsideLands,0x566677,0x2a3a32,.018),
  custom(27,'Tomorrowland · Mainstage',buildTomorrowland,0x211c35,0x252033,.021),
  custom(28,'Sphere · Las Vegas',buildSphere,0x0e1630,0x192134,.017),
  custom(29,'Palace of Fine Arts · San Francisco',buildPalaceOfFineArts,0x898399,0x6a6269,.014),
  custom(30,'Painted Ladies · San Francisco',buildPaintedLadies,0x8791ae,0x435047,.015),
  studio(16,'Studio · Charcoal',0x1c2533),
  studio(17,'Studio · Ivory',0xf1e7d7),
  studio(18,'Studio · Pastel Lilac',0xc4b2e2),
  studio(19,'Studio · Pastel Mint',0x9ac6b1),
];

const venuesById = new Map(venueCatalog.map(venue => [venue.id, venue]));

export function resolveVenue(id) {
  return venuesById.get(id) ?? venuesById.get(DEFAULT_VENUE);
}

export function installVenueOptions(select) {
  select.replaceChildren(...venueCatalog.map(({id,title}) => new Option(title, String(id))));
}
