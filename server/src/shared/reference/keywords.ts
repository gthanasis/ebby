/**
 * Words that sort a payment, as data: what banks write for a kind of payment, and the names of shops and services.
 * Each rule holds the words that mean the same everywhere and, apart, those of one country (only Greece so far), so a
 * country's words can be told from the rest and another country's added beside them. Rules are tried in order and the
 * first match wins (categories.ts). A word matches where a word of the payment's text starts; one with a trailing space
 * only as a whole word.
 */

export type KeywordRule = { category: string; everywhere?: string[]; GR?: string[] };

/** What a bank writes for a kind of payment, tried before anything else about it. */
export const BANK_WORDING: KeywordRule[] = [
  { category: "card_payment", GR: ["ΠΛΗΡΩΜΗ ΚΑΡΤΑΣ", "ΠΛΗΡΩΜΗ VISA", "ΠΛΗΡΩΜΗ MASTERCARD"] },
  { category: "transfer", everywhere: ["REVOLUT"], GR: ["ΕΚΔΟΣΗ ΕΝΤΟΛΗΣ", "ΠΡΟΙΟΝ ΕΝΤΟΛΗΣ", "ΑΝΤ. ΕΚΔΟΣΗΣ", "ΚΑΤΑΘΕΣΗ"] },
  { category: "housing", GR: ["ΝΟΙΚΙ", "ΕΝΟΙΚΙΟ"] },
  { category: "loans", everywhere: ["LOAN INSTALMENT", "LOAN REPAYMENT", "MORTGAGE"], GR: ["ΔΟΣΗ ΔΑΝΕΙΟΥ", "ΔΟΣΗ ΣΤΕΓΑΣΤΙΚΟΥ", "ΔΟΣΗ ΚΑΤΑΝΑΛΩΤΙΚΟΥ"] },
  { category: "insurance", GR: ["ΑΣΦΑΛΙΣΤΡ", "SYNALLAGI ASFALISTRO", "ΑΣΦΑΛΙΣΤΙΚ"] },
  { category: "fees", GR: ["ΕΞΟΔΑ", "ΕΤΗΣΙΑ ΣΥΝΔΡΟΜΗ", "ΦΟΡΟΣ", "ΤΟΚΟΙ ΥΠΕΡΗΜΕΡΙΑΣ"] },
  { category: "cash", everywhere: ["ATM "], GR: ["ΑΝΑΛΗΨΗ", "ΥΠΕΡΑΝΑΛΗΨΗ"] },
  { category: "people", GR: ["ΕΝΤΟΛΗ INSTANT", "ΕΝΤΟΛΗ ΙΝSΤΑΝΤ"] },
  { category: "bills", GR: ["ΔΙΑΦΟΡΕΣ ΠΛΗΡΩΜΕΣ"] },
  { category: "bills", everywhere: ["VODAFONE"], GR: ["SDDFTSID", "ΔΕΗ", "ΕΥΔΑΠ", "COSMOTE", "NOVA", "ΗΡΩΝ", "ZENITH"] },
  { category: "subscriptions", GR: ["ΣΥΝΔΡΟΜΕΣ"] },
];

/** Shops and services by name, tried after what the bank wrote, and before a card's category code. */
export const SHOPS: KeywordRule[] = [
  // Before delivery: its "BOX" would otherwise catch subscription names that contain it.
  { category: "subscriptions", everywhere: ["NETFLIX", "SPOTIFY", "CURSOR", "OPENAI", "ANTHROPIC", "GOOGLE", "ITUNES", "APPLE.COM",
    "YOUTUBE", "DISNEY", "GITHUB", "ICLOUD", "MICROSOFT", "ADOBE", "CHATGPT", "CLAUDE", "PATREON", "HETZNER", "CLOUDFLARE", "VERCEL",
    "DIGITALOCEAN"] },
  { category: "delivery", everywhere: ["WOLT", "DELIVERY"], GR: ["EFOOD", "BOX "] },
  { category: "groceries", everywhere: ["LIDL", "SUPER MARKET", "WHOLEFDS", "WHOLE FOODS", "TRADER JOE", "ALBERT HEIJN", "JUMBO SUPERMARKT"],
    GR: ["AB ", "AB_", "ΑΒ_", "KRITIKOS", "SKLAVENITIS", "ΣΚΛΑΒΕΝΙΤΗΣ", "MASOUTIS", "MY MARKET", "GALAXIAS", "BAZAAR", "MARGARONIS",
      "FOURNOS", "ARTOPOIEIO"] },
  { category: "car", everywhere: ["PARKING", "SHELL", "BP ", "UBER", "UBR*", "FREENOW", "FUELS"],
    GR: ["ODOS", "AUTOPARK", "REVOIL", "EKO ", "AVIN", "AEGEAN OIL", "ELINOIL", "BEAT", "OASA", "ATHENS METRO", "MOREAS", "GEFYRA", "KTEO",
      "MOTORAID", "FEDOIL"] },
  { category: "leisure", everywhere: ["STEAM", "PLAYSTATION", "NINTENDO", "CINEMA"], GR: ["VILLAGE", "NOVIBET", "GAMEHOUSE"] },
  { category: "investments", everywhere: ["BINANCE", "COINBASE", "KRAKEN", "BITSTAMP", "CRYPTO.COM", "BITPANDA", "TRADE REPUBLIC", "ETORO",
    "DEGIRO", "INTERACTIVE BROKERS", "IBKR", "TRADING 212", "TRADING212", "FREEDOM24", "LIGHTYEAR", "SCALABLE CAPITAL"],
    GR: ["ΜΑΚΡΟΧΡΟΝΙΟ ΑΠΟΤΑΜΙΕΥΤΙΚΟ"] },
  { category: "insurance", everywhere: ["ALLIANZ", "GENERALI", "ERGO ", "AXA ", "METLIFE"],
    GR: ["INTERAMERICAN", "ETHNIKI ASFALISTIKI", "ΕΘΝΙΚΗ ΑΣΦΑΛΙΣΤΙΚΗ", "NN HELLAS", "NN HELLENIC", "EUROLIFE", "MINETTA", "HELLAS DIRECT",
      "INTERLIFE", "EUROPAIKI PISTI", "ΕΥΡΩΠΑΪΚΗ ΠΙΣΤΗ"] },
  { category: "education", everywhere: ["UDEMY", "COURSERA", "DUOLINGO", "MASTERCLASS", "SKILLSHARE", "PLURALSIGHT", "UNIVERSITY", "SCHOOL",
    "BRITISH COUNCIL"],
    GR: ["FRONTISTIRIO", "ΦΡΟΝΤΙΣΤΗΡΙΟ", "PANEPISTIMIO", "ΠΑΝΕΠΙΣΤΗΜΙΟ", "ΣΧΟΛΕΙΟ", "ΕΚΠΑΙΔΕΥΤ", "ΔΙΔΑΚΤΡΑ", "HELLENIC AMERICAN"] },
  { category: "kids", everywhere: ["BABY", "MOTHERCARE", "PRENATAL", "KIDS"],
    GR: ["ΠΑΙΔΙΚΟΣ ΣΤΑΘΜΟΣ", "PAIDIKOS STATHMOS", "PAIDIKO", "ΠΑΙΔΙΚΑ", "ZIPPY"] },
  { category: "gifts", everywhere: ["UNICEF", "ACTIONAID", "DOCTORS WITHOUT BORDERS", "RED CROSS", "GREENPEACE", "WWF", "DONATION", "GOFUNDME",
    "FLOWERS"],
    GR: ["ΓΙΑΤΡΟΙ ΧΩΡΙΣ ΣΥΝΟΡΑ", "ΕΡΥΘΡΟΣ ΣΤΑΥΡΟΣ", "ΧΑΜΟΓΕΛΟ ΤΟΥ ΠΑΙΔΙΟΥ", "ΔΩΡΕΑ", "ΑΝΘΟΠΩΛΕΙΟ", "ANTHOPOLEIO"] },
  { category: "bills", everywhere: ["VODAFONE"], GR: ["COSMOTE", "NOVA", "ΔΕΗ", "DEI ", "EYDAP"] },
  { category: "shopping", everywhere: ["AMAZON", "IKEA", "ZARA", "H&M", "LEROY MERLIN", "ACTION STORES", "LOGITECH", "GLOBALE", "TARGET",
    "SHOP", "PAYPAL"],
    GR: ["SKROUTZ", "PUBLIC", "PLAISIO", "KOTSOVOLOS", "JUMBO", "ATTIKA"] },
  { category: "personal_care", everywhere: ["BARBER", "HAIR"] },
  { category: "pets", everywhere: ["PET "], GR: ["ANIMAL.GR"] },
  { category: "health", everywhere: ["PHARM", "GYM", "FITNESS", "FITN", "CLINIC", "SURGERY"], GR: ["ΦΑΡΜΑΚ", "FARMAKEIO", "IATR"] },
  { category: "travel", everywhere: ["RYANAIR", "BOOKING", "AIRBNB", "HOTEL", "FERRY"], GR: ["AEGEAN", "BLUE STAR", "SEAJETS", "MYTRIP"] },
  { category: "eating_out", everywhere: ["CAFE", "COFFEE", "DOMINO", "PIZZA", "BAKERY", "BURGER"], GR: ["KAFE", "FLAKE"] },
];
