// Every plate you can find: the 50 US states, DC, and Canada's 13 provinces and
// territories. US entries carry a position on a 12 x 8 tile map (x = column,
// y = row) that roughly follows the real map. Shared by the server (to
// validate) and the browser (to draw).

export const REGIONS = [
  // row 0
  { code: "AK", name: "Alaska", x: 0, y: 0 },
  { code: "ME", name: "Maine", x: 11, y: 0 },
  // row 1
  { code: "WI", name: "Wisconsin", x: 6, y: 1 },
  { code: "VT", name: "Vermont", x: 10, y: 1 },
  { code: "NH", name: "New Hampshire", x: 11, y: 1 },
  // row 2
  { code: "WA", name: "Washington", x: 1, y: 2 },
  { code: "ID", name: "Idaho", x: 2, y: 2 },
  { code: "MT", name: "Montana", x: 3, y: 2 },
  { code: "ND", name: "North Dakota", x: 4, y: 2 },
  { code: "MN", name: "Minnesota", x: 5, y: 2 },
  { code: "IL", name: "Illinois", x: 6, y: 2 },
  { code: "MI", name: "Michigan", x: 7, y: 2 },
  { code: "NY", name: "New York", x: 9, y: 2 },
  { code: "MA", name: "Massachusetts", x: 10, y: 2 },
  // row 3
  { code: "OR", name: "Oregon", x: 1, y: 3 },
  { code: "NV", name: "Nevada", x: 2, y: 3 },
  { code: "WY", name: "Wyoming", x: 3, y: 3 },
  { code: "SD", name: "South Dakota", x: 4, y: 3 },
  { code: "IA", name: "Iowa", x: 5, y: 3 },
  { code: "IN", name: "Indiana", x: 6, y: 3 },
  { code: "OH", name: "Ohio", x: 7, y: 3 },
  { code: "PA", name: "Pennsylvania", x: 8, y: 3 },
  { code: "NJ", name: "New Jersey", x: 9, y: 3 },
  { code: "CT", name: "Connecticut", x: 10, y: 3 },
  { code: "RI", name: "Rhode Island", x: 11, y: 3 },
  // row 4
  { code: "CA", name: "California", x: 1, y: 4 },
  { code: "UT", name: "Utah", x: 2, y: 4 },
  { code: "CO", name: "Colorado", x: 3, y: 4 },
  { code: "NE", name: "Nebraska", x: 4, y: 4 },
  { code: "MO", name: "Missouri", x: 5, y: 4 },
  { code: "KY", name: "Kentucky", x: 6, y: 4 },
  { code: "WV", name: "West Virginia", x: 7, y: 4 },
  { code: "VA", name: "Virginia", x: 8, y: 4 },
  { code: "MD", name: "Maryland", x: 9, y: 4 },
  { code: "DE", name: "Delaware", x: 10, y: 4 },
  // row 5
  { code: "AZ", name: "Arizona", x: 2, y: 5 },
  { code: "NM", name: "New Mexico", x: 3, y: 5 },
  { code: "KS", name: "Kansas", x: 4, y: 5 },
  { code: "AR", name: "Arkansas", x: 5, y: 5 },
  { code: "TN", name: "Tennessee", x: 6, y: 5 },
  { code: "NC", name: "North Carolina", x: 7, y: 5 },
  { code: "SC", name: "South Carolina", x: 8, y: 5 },
  { code: "DC", name: "Washington, D.C.", x: 9, y: 5 },
  // row 6
  { code: "OK", name: "Oklahoma", x: 4, y: 6 },
  { code: "LA", name: "Louisiana", x: 5, y: 6 },
  { code: "MS", name: "Mississippi", x: 6, y: 6 },
  { code: "AL", name: "Alabama", x: 7, y: 6 },
  { code: "GA", name: "Georgia", x: 8, y: 6 },
  // row 7
  { code: "HI", name: "Hawaii", x: 0, y: 7 },
  { code: "TX", name: "Texas", x: 4, y: 7 },
  { code: "FL", name: "Florida", x: 8, y: 7 },
].map((r) => ({ ...r, country: "US" })).concat(
  [
    ["BC", "British Columbia"],
    ["AB", "Alberta"],
    ["SK", "Saskatchewan"],
    ["MB", "Manitoba"],
    ["ON", "Ontario"],
    ["QC", "Quebec"],
    ["NB", "New Brunswick"],
    ["NS", "Nova Scotia"],
    ["PE", "Prince Edward Island"],
    ["NL", "Newfoundland and Labrador"],
    ["YT", "Yukon"],
    ["NT", "Northwest Territories"],
    ["NU", "Nunavut"],
  ].map(([code, name]) => ({ code: `CA-${code}`, short: code, name, country: "CA" }))
);

export const REGION_BY_CODE = new Map(REGIONS.map((r) => [r.code, r]));
