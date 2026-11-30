/**
 * Getting there and living there: flight search links and a fare estimate from your home airport, and the cost of a
 * holiday day.
 *
 * Flights: there is no free, keyless, legal source of real fares (Google Flights, Skyscanner and Kayak forbid
 * scraping; Amadeus and Kiwi need keys), so the app opens prefilled searches on those sites and shows an *estimate*
 * from the great-circle distance: a return economy ticket bought a few weeks ahead costs roughly
 * 40–90 € of fixed costs (taxes, airport fees) plus 5–11 cents per km of distance, in 2025–2026 euros. Wide on
 * purpose: a band to compare destinations, not a price.
 *
 * Day cost: computed in the weekly pipeline (backend/cinegraph/domains/places.py) from the World Bank price level
 * ratio, CC BY 4.0, and stored on each place as meta.day = [budget, mid, comfort] in euros per person.
 */
import type { Entity } from "./types";
import { kmBetween } from "./tips";

export interface Airport { code: string; city: string; lat: number; lon: number }

// Major airports (IATA code, city, position): the home airport choices and the destination end of search links.
const RAW = `CDG|Paris|49.01|2.55;ORY|Paris Orly|48.73|2.38;LYS|Lyon|45.73|5.08;MRS|Marseille|43.44|5.22;NCE|Nice|43.66|7.22;TLS|Toulouse|43.63|1.37;BOD|Bordeaux|44.83|-0.72;NTE|Nantes|47.16|-1.61;LIL|Lille|50.56|3.09;SXB|Strasbourg|48.54|7.63;MPL|Montpellier|43.58|3.96;BIQ|Biarritz|43.47|-1.52;AJA|Ajaccio|41.92|8.80;BIA|Bastia|42.55|9.48;RNS|Rennes|48.07|-1.73;BRU|Brussels|50.90|4.48;GVA|Geneva|46.24|6.11;ZRH|Zurich|47.46|8.55;BSL|Basel|47.60|7.53;LUX|Luxembourg|49.63|6.21;AMS|Amsterdam|52.31|4.76;LHR|London|51.47|-0.45;LGW|London Gatwick|51.15|-0.18;MAN|Manchester|53.35|-2.28;EDI|Edinburgh|55.95|-3.37;DUB|Dublin|53.42|-6.27;MAD|Madrid|40.49|-3.57;BCN|Barcelona|41.30|2.08;VLC|Valencia|39.49|-0.48;AGP|Málaga|36.67|-4.50;SVQ|Seville|37.42|-5.89;PMI|Palma de Mallorca|39.55|2.74;IBZ|Ibiza|38.87|1.37;BIO|Bilbao|43.30|-2.91;LPA|Gran Canaria|27.93|-15.39;TFS|Tenerife|28.04|-16.57;LIS|Lisbon|38.77|-9.13;OPO|Porto|41.24|-8.68;FAO|Faro|37.01|-7.97;FNC|Madeira|32.70|-16.77;PDL|Azores|37.74|-25.70;FCO|Rome|41.80|12.25;MXP|Milan|45.63|8.72;VCE|Venice|45.51|12.35;NAP|Naples|40.88|14.29;FLR|Florence|43.81|11.20;BLQ|Bologna|44.53|11.29;CTA|Catania|37.47|15.07;PMO|Palermo|38.18|13.09;CAG|Cagliari|39.25|9.06;OLB|Olbia|40.90|9.52;BRI|Bari|41.14|16.76;TRN|Turin|45.20|7.65;FRA|Frankfurt|50.03|8.56;MUC|Munich|48.35|11.79;BER|Berlin|52.37|13.50;HAM|Hamburg|53.63|9.99;DUS|Düsseldorf|51.29|6.77;CGN|Cologne|50.87|7.14;VIE|Vienna|48.11|16.57;PRG|Prague|50.10|14.26;BUD|Budapest|47.44|19.26;WAW|Warsaw|52.17|20.97;KRK|Kraków|50.08|19.78;CPH|Copenhagen|55.62|12.66;ARN|Stockholm|59.65|17.92;OSL|Oslo|60.19|11.10;HEL|Helsinki|60.32|24.96;KEF|Reykjavík|63.99|-22.62;ATH|Athens|37.94|23.94;HER|Heraklion|35.34|25.18;JTR|Santorini|36.40|25.48;JMK|Mykonos|37.44|25.35;RHO|Rhodes|36.41|28.09;CFU|Corfu|39.60|19.91;SKG|Thessaloniki|40.52|22.97;IST|Istanbul|41.26|28.74;AYT|Antalya|36.90|30.80;DBV|Dubrovnik|42.56|18.27;SPU|Split|43.54|16.30;ZAG|Zagreb|45.74|16.07;LJU|Ljubljana|46.22|14.46;OTP|Bucharest|44.57|26.08;SOF|Sofia|42.70|23.41;BEG|Belgrade|44.82|20.31;TIA|Tirana|41.41|19.72;MLA|Malta|35.86|14.48;LCA|Larnaca|34.88|33.63;RAK|Marrakesh|31.61|-8.04;CMN|Casablanca|33.37|-7.59;RBA|Rabat|34.05|-6.75;FEZ|Fez|33.93|-4.98;TNG|Tangier|35.73|-5.92;TUN|Tunis|36.85|10.23;DJE|Djerba|33.87|10.78;ALG|Algiers|36.69|3.22;CAI|Cairo|30.12|31.41;HRG|Hurghada|27.18|33.80;SSH|Sharm el-Sheikh|27.98|34.39;DSS|Dakar|14.67|-17.07;ABJ|Abidjan|5.26|-3.93;NBO|Nairobi|-1.32|36.93;ZNZ|Zanzibar|-6.22|39.22;ADD|Addis Ababa|8.98|38.80;JNB|Johannesburg|-26.14|28.25;CPT|Cape Town|-33.97|18.60;MRU|Mauritius|-20.43|57.68;RUN|Réunion|-20.89|55.51;SEZ|Seychelles|-4.67|55.52;TNR|Antananarivo|-18.80|47.48;DXB|Dubai|25.25|55.36;AUH|Abu Dhabi|24.43|54.65;DOH|Doha|25.27|51.61;MCT|Muscat|23.59|58.28;AMM|Amman|31.72|35.99;TLV|Tel Aviv|32.01|34.89;BEY|Beirut|33.82|35.49;RUH|Riyadh|24.96|46.70;DEL|Delhi|28.56|77.10;BOM|Mumbai|19.09|72.87;GOI|Goa|15.38|73.83;BLR|Bangalore|13.20|77.71;MAA|Chennai|12.99|80.17;CCU|Kolkata|22.65|88.45;CMB|Colombo|7.18|79.88;MLE|Malé|4.19|73.53;KTM|Kathmandu|27.70|85.36;BKK|Bangkok|13.69|100.75;HKT|Phuket|8.11|98.31;CNX|Chiang Mai|18.77|98.96;USM|Koh Samui|9.55|100.06;SGN|Ho Chi Minh City|10.82|106.65;HAN|Hanoi|21.22|105.81;DAD|Da Nang|16.04|108.20;REP|Siem Reap|13.41|103.81;PNH|Phnom Penh|11.55|104.84;VTE|Vientiane|17.99|102.56;RGN|Yangon|16.91|96.13;KUL|Kuala Lumpur|2.75|101.71;SIN|Singapore|1.36|103.99;CGK|Jakarta|-6.13|106.66;DPS|Bali|-8.75|115.17;MNL|Manila|14.51|121.02;CEB|Cebu|10.31|123.98;HKG|Hong Kong|22.31|113.92;MFM|Macau|22.15|113.59;TPE|Taipei|25.08|121.23;PEK|Beijing|40.08|116.58;PVG|Shanghai|31.14|121.81;CAN|Guangzhou|23.39|113.30;CTU|Chengdu|30.58|103.95;XIY|Xi'an|34.45|108.75;ICN|Seoul|37.46|126.44;PUS|Busan|35.18|128.94;NRT|Tokyo|35.77|140.39;HND|Tokyo Haneda|35.55|139.78;KIX|Osaka|34.43|135.24;CTS|Sapporo|42.78|141.69;OKA|Okinawa|26.20|127.65;FUK|Fukuoka|33.59|130.45;SYD|Sydney|-33.95|151.18;MEL|Melbourne|-37.67|144.84;BNE|Brisbane|-27.38|153.12;PER|Perth|-31.94|115.97;CNS|Cairns|-16.88|145.75;AKL|Auckland|-37.01|174.79;CHC|Christchurch|-43.49|172.53;ZQN|Queenstown|-45.02|168.74;NAN|Fiji|-17.76|177.44;PPT|Tahiti|-17.55|-149.61;NOU|Nouméa|-22.01|166.21;JFK|New York|40.64|-73.78;EWR|Newark|40.69|-74.17;BOS|Boston|42.36|-71.01;IAD|Washington|38.95|-77.46;PHL|Philadelphia|39.87|-75.24;ATL|Atlanta|33.64|-84.43;MIA|Miami|25.79|-80.29;MCO|Orlando|28.43|-81.31;ORD|Chicago|41.98|-87.90;DFW|Dallas|32.90|-97.04;IAH|Houston|29.98|-95.34;MSY|New Orleans|29.99|-90.26;DEN|Denver|39.86|-104.67;LAS|Las Vegas|36.08|-115.15;PHX|Phoenix|33.43|-112.01;LAX|Los Angeles|33.94|-118.41;SFO|San Francisco|37.62|-122.38;SEA|Seattle|47.45|-122.31;HNL|Honolulu|21.32|-157.92;ANC|Anchorage|61.17|-149.99;YUL|Montreal|45.47|-73.74;YQB|Quebec City|46.79|-71.39;YYZ|Toronto|43.68|-79.63;YVR|Vancouver|49.19|-123.18;YYC|Calgary|51.13|-114.01;MEX|Mexico City|19.44|-99.07;CUN|Cancún|21.04|-86.87;GDL|Guadalajara|20.52|-103.31;HAV|Havana|22.99|-82.41;PUJ|Punta Cana|18.57|-68.36;SDQ|Santo Domingo|18.43|-69.67;MBJ|Montego Bay|18.50|-77.91;PTP|Guadeloupe|16.27|-61.53;FDF|Martinique|14.59|-61.00;SJU|San Juan|18.44|-66.00;SJO|San José|9.99|-84.21;PTY|Panama City|9.07|-79.38;BOG|Bogotá|4.70|-74.15;CTG|Cartagena|10.44|-75.51;MDE|Medellín|6.16|-75.42;UIO|Quito|-0.13|-78.36;LIM|Lima|-12.02|-77.11;CUZ|Cusco|-13.54|-71.94;LPB|La Paz|-16.51|-68.19;SCL|Santiago|-33.39|-70.79;EZE|Buenos Aires|-34.82|-58.54;MVD|Montevideo|-34.84|-56.03;GRU|São Paulo|-23.43|-46.47;GIG|Rio de Janeiro|-22.81|-43.25;SSA|Salvador|-12.91|-38.33;REC|Recife|-8.13|-34.92;FOR|Fortaleza|-3.78|-38.53;CAY|Cayenne|4.82|-52.36`;

export const AIRPORTS: Airport[] = RAW.split(";").map((r) => {
  const [code, city, lat, lon] = r.split("|");
  return { code, city, lat: +lat, lon: +lon };
});
export const airport = (code?: string): Airport => AIRPORTS.find((a) => a.code === code) ?? AIRPORTS[0];

/** The closest listed airport within `maxKm` of a place (for the destination end of search links). */
export function nearestAirport(at: { lat: number; lon: number }, maxKm = 150): Airport | null {
  let best: Airport | null = null, bestKm = maxKm;
  for (const a of AIRPORTS) {
    const d = kmBetween(at, a);
    if (d <= bestKm) [best, bestKm] = [a, d];
  }
  return best;
}

export interface FlightEstimate { km: number; low: number; high: number; hours: number }

const round10 = (x: number) => Math.round(x / 10) * 10;
/** Return economy fare band from the great-circle distance (see the comment at the top). null when it's next door. */
export function flightEstimate(from: { lat: number; lon: number }, to: { lat: number; lon: number }): FlightEstimate | null {
  const km = Math.round(kmBetween(from, to));
  if (km < 300) return null; // closer than that, you'd take the train or drive
  return { km, low: round10(40 + 0.05 * km), high: round10(90 + 0.11 * km), hours: Math.round((km / 800 + 0.6) * 2) / 2 };
}

/** Prefilled searches on the big comparison sites (they keep their own prices; nothing is fetched from them). */
export function flightLinks(from: Airport, to: { name: string; airport: Airport | null }, lang: "en" | "fr") {
  const q = encodeURIComponent(`${lang === "fr" ? "Vols de" : "Flights from"} ${from.code} ${lang === "fr" ? "à" : "to"} ${to.airport?.code ?? to.name}`);
  const f = from.code.toLowerCase();
  const t = to.airport?.code.toLowerCase();
  const tld = lang === "fr" ? "fr" : "com";
  return [
    { name: "Google Flights", url: `https://www.google.com/travel/flights?q=${q}&hl=${lang}` },
    { name: "Skyscanner", url: t ? `https://www.skyscanner.${tld === "com" ? "net" : "fr"}/transport/flights/${f}/${t}/` : `https://www.skyscanner.${tld === "com" ? "net" : "fr"}/transport/flights-from/${f}/` },
    { name: "Kayak", url: t ? `https://www.kayak.${tld}/flights/${from.code}-${to.airport!.code}` : `https://www.kayak.${tld}/explore/${from.code}-anywhere` },
  ];
}

/** Cost of a holiday day for one person (euros), stored by the weekly pipeline: [budget, mid, comfort]. */
export function dayCost(e: Entity): [number, number, number] | null {
  const d = e.item?.meta?.day;
  return Array.isArray(d) && d.length === 3 && d.every((x) => typeof x === "number") ? (d as [number, number, number]) : null;
}
/** Price level relative to France (1 = as expensive as France). */
export const priceLevel = (e: Entity): number | null => (typeof e.item?.meta?.plr === "number" ? (e.item.meta.plr as number) : null);
