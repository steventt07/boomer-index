import { canReuseMethod } from "./history";
import { compareRankedScores } from "./ranking";
// Fortune 500 companies (rank, legal-ish display name, primary public domain).
// Public reference data used only to decide which real companies to look up.
// No scores live here: every score comes from a real lookup of public signals.

export type Fortune500Company = { rank: number; company: string; domain: string };

export const FORTUNE_500: readonly Fortune500Company[] = [
  { rank: 1, company: "Amazon", domain: "amazon.com" },
  { rank: 2, company: "Walmart", domain: "walmart.com" },
  { rank: 3, company: "UnitedHealth", domain: "unitedhealthgroup.com" },
  { rank: 4, company: "Apple", domain: "apple.com" },
  { rank: 5, company: "Alphabet", domain: "abc.xyz" },
  { rank: 6, company: "CVS Health", domain: "cvshealth.com" },
  { rank: 7, company: "McKesson", domain: "mckesson.com" },
  { rank: 8, company: "Berkshire Hathaway", domain: "berkshirehathaway.com" },
  { rank: 9, company: "Exxon Mobil", domain: "exxonmobil.com" },
  { rank: 10, company: "Cencora", domain: "cencora.com" },
  { rank: 11, company: "Microsoft", domain: "microsoft.com" },
  { rank: 12, company: "Costco", domain: "costco.com" },
  { rank: 13, company: "Cigna", domain: "thecignagroup.com" },
  { rank: 14, company: "Cardinal Health", domain: "cardinalhealth.com" },
  { rank: 15, company: "Elevance Health", domain: "elevancehealth.com" },
  { rank: 16, company: "Ford Motor", domain: "ford.com" },
  { rank: 17, company: "Meta", domain: "meta.com" },
  { rank: 18, company: "Chevron", domain: "chevron.com" },
  { rank: 19, company: "General Motors", domain: "gm.com" },
  { rank: 20, company: "Nvidia", domain: "nvidia.com" },
  { rank: 21, company: "Centene", domain: "centene.com" },
  { rank: 22, company: "JPMorgan Chase", domain: "jpmorganchase.com" },
  { rank: 23, company: "Home Depot", domain: "homedepot.com" },
  { rank: 24, company: "Walgreens", domain: "walgreensbootsalliance.com" },
  { rank: 25, company: "Fannie Mae", domain: "fanniemae.com" },
  { rank: 26, company: "Kroger", domain: "thekrogerco.com" },
  { rank: 27, company: "Verizon", domain: "verizon.com" },
  { rank: 28, company: "Marathon Petroleum", domain: "marathonpetroleum.com" },
  { rank: 29, company: "Phillips 66", domain: "phillips66.com" },
  { rank: 30, company: "StoneX", domain: "stonex.com" },
  { rank: 31, company: "Humana", domain: "humana.com" },
  { rank: 32, company: "AT&T", domain: "att.com" },
  { rank: 33, company: "Comcast", domain: "comcast.com" },
  { rank: 34, company: "State Farm", domain: "statefarm.com" },
  { rank: 35, company: "Freddie Mac", domain: "freddiemac.com" },
  { rank: 36, company: "Valero Energy", domain: "valero.com" },
  { rank: 37, company: "Target", domain: "target.com" },
  { rank: 38, company: "Dell Technologies", domain: "delltechnologies.com" },
  { rank: 39, company: "Bank of America", domain: "bankofamerica.com" },
  { rank: 40, company: "Tesla", domain: "tesla.com" },
  { rank: 41, company: "Walt Disney", domain: "thewaltdisneycompany.com" },
  { rank: 42, company: "PepsiCo", domain: "pepsico.com" },
  { rank: 43, company: "Johnson & Johnson", domain: "jnj.com" },
  { rank: 44, company: "UPS", domain: "ups.com" },
  { rank: 45, company: "FedEx", domain: "fedex.com" },
  { rank: 46, company: "RTX", domain: "rtx.com" },
  { rank: 47, company: "Progressive", domain: "progressive.com" },
  { rank: 48, company: "Procter & Gamble", domain: "pginvestor.com" },
  { rank: 49, company: "Lowe's", domain: "lowes.com" },
  { rank: 50, company: "Archer Daniels Midland", domain: "adm.com" },
  { rank: 51, company: "Sysco", domain: "sysco.com" },
  { rank: 52, company: "Albertsons", domain: "albertsonscompanies.com" },
  { rank: 53, company: "Boeing", domain: "boeing.com" },
  { rank: 54, company: "Energy Transfer", domain: "energytransfer.com" },
  { rank: 55, company: "Wells Fargo", domain: "wellsfargo.com" },
  { rank: 56, company: "Citi", domain: "citigroup.com" },
  { rank: 57, company: "HCA Healthcare", domain: "hcahealthcare.com" },
  { rank: 58, company: "Lockheed Martin", domain: "lockheedmartin.com" },
  { rank: 59, company: "MetLife", domain: "metlife.com" },
  { rank: 60, company: "Morgan Stanley", domain: "morganstanley.com" },
  { rank: 61, company: "Allstate", domain: "allstate.com" },
  { rank: 62, company: "IBM", domain: "ibm.com" },
  { rank: 63, company: "American Express", domain: "americanexpress.com" },
  { rank: 64, company: "Caterpillar", domain: "caterpillar.com" },
  { rank: 65, company: "Merck", domain: "merck.com" },
  { rank: 66, company: "Delta Airlines", domain: "delta.com" },
  { rank: 67, company: "Pfizer", domain: "pfizer.com" },
  { rank: 68, company: "New York Life Insurance", domain: "newyorklife.com" },
  { rank: 69, company: "Performance Food", domain: "pfgc.com" },
  { rank: 70, company: "ConocoPhillips", domain: "conocophillips.com" },
  { rank: 71, company: "Oracle", domain: "oracle.com" },
  { rank: 72, company: "TD Synnex", domain: "tdsynnex.com" },
  { rank: 73, company: "Publix Super Markets", domain: "publix.com" },
  { rank: 74, company: "Broadcom", domain: "broadcom.com" },
  { rank: 75, company: "AbbVie", domain: "abbvie.com" },
  { rank: 76, company: "Eli Lilly", domain: "lilly.com" },
  { rank: 77, company: "TJX", domain: "tjx.com" },
  { rank: 78, company: "Nationwide", domain: "nationwide.com" },
  { rank: 79, company: "United Airlines", domain: "united.com" },
  { rank: 80, company: "Cisco Systems", domain: "cisco.com" },
  { rank: 81, company: "Prudential Financial", domain: "prudential.com" },
  { rank: 82, company: "Goldman Sachs", domain: "goldmansachs.com" },
  { rank: 83, company: "HP", domain: "hp.com" },
  { rank: 84, company: "Charter Communications", domain: "charter.com" },
  { rank: 85, company: "Tyson Foods", domain: "tysonfoods.com" },
  { rank: 86, company: "American Airlines", domain: "aa.com" },
  { rank: 87, company: "Intel", domain: "intel.com" },
  { rank: 88, company: "Enterprise Products Partners", domain: "enterpriseproducts.com" },
  { rank: 89, company: "General Dynamics", domain: "gd.com" },
  { rank: 90, company: "Ingram Micro", domain: "ingrammicro.com" },
  { rank: 91, company: "Liberty Mutual Insurance", domain: "libertymutual.com" },
  { rank: 92, company: "Uber", domain: "uber.com" },
  { rank: 93, company: "USAA", domain: "usaa.com" },
  { rank: 94, company: "Travelers", domain: "travelers.com" },
  { rank: 95, company: "Bristol-Myers Squibb", domain: "bms.com" },
  { rank: 96, company: "Coca-Cola", domain: "coca-colacompany.com" },
  { rank: 97, company: "TIAA", domain: "tiaa.org" },
  { rank: 98, company: "Plains GP", domain: "plains.com" },
  { rank: 99, company: "Nike", domain: "nike.com" },
  { rank: 100, company: "Deere", domain: "deere.com" },
  { rank: 101, company: "Qualcomm", domain: "qualcomm.com" },
  { rank: 102, company: "General Electric", domain: "ge.com" },
  { rank: 103, company: "Abbott Laboratories", domain: "abbott.com" },
  { rank: 104, company: "Thermo Fisher Scientific", domain: "thermofisher.com" },
  { rank: 105, company: "Netflix", domain: "netflix.com" },
  { rank: 106, company: "Mass Mutual", domain: "massmutual.com" },
  { rank: 107, company: "Molina Healthcare", domain: "molinahealthcare.com" },
  { rank: 108, company: "Dollar General", domain: "dollargeneral.com" },
  { rank: 109, company: "Best Buy", domain: "bestbuy.com" },
  { rank: 110, company: "Northwestern Mutual", domain: "northwesternmutual.com" },
  { rank: 111, company: "Northrop Grumman", domain: "northropgrumman.com" },
  { rank: 112, company: "Dow", domain: "dow.com" },
  { rank: 113, company: "Honeywell", domain: "honeywell.com" },
  { rank: 114, company: "Salesforce", domain: "salesforce.com" },
  { rank: 115, company: "Visa", domain: "visa.com" },
  { rank: 116, company: "Philip Morris", domain: "pmi.com" },
  { rank: 117, company: "CBRE", domain: "cbre.com" },
  { rank: 118, company: "CHS", domain: "chsinc.com" },
  { rank: 119, company: "US Foods", domain: "usfoods.com" },
  { rank: 120, company: "Warner Bros. Discovery", domain: "wbd.com" },
  { rank: 121, company: "GE Vernova", domain: "gevernova.com" },
  { rank: 122, company: "World Kinect", domain: "world-kinect.com" },
  { rank: 123, company: "Mondelez", domain: "mondelezinternational.com" },
  { rank: 124, company: "Lithia Motors", domain: "lithiadriveway.com" },
  { rank: 125, company: "Micron Technology", domain: "micron.com" },
  { rank: 126, company: "Starbucks", domain: "starbucks.com" },
  { rank: 127, company: "Amgen", domain: "amgen.com" },
  { rank: 128, company: "Lennar", domain: "lennar.com" },
  { rank: 129, company: "Hewlett Packard", domain: "hpe.com" },
  { rank: 130, company: "D.R. Horton", domain: "drhorton.com" },
  { rank: 131, company: "Coupang", domain: "aboutcoupang.com" },
  { rank: 132, company: "Cummins", domain: "cummins.com" },
  { rank: 133, company: "GuideWell Mutual", domain: "guidewell.com" },
  { rank: 134, company: "PayPal", domain: "paypal.com" },
  { rank: 135, company: "Advanced Micro Devices", domain: "amd.com" },
  { rank: 136, company: "Nucor", domain: "nucor.com" },
  { rank: 137, company: "United Natural Foods", domain: "unfi.com" },
  { rank: 138, company: "Oneok", domain: "oneok.com" },
  { rank: 139, company: "Mastercard", domain: "mastercard.com" },
  { rank: 140, company: "Duke Energy", domain: "duke-energy.com" },
  { rank: 141, company: "Ferguson", domain: "ferguson.com" },
  { rank: 142, company: "Penske Automotive", domain: "penskeautomotive.com" },
  { rank: 143, company: "Jabil", domain: "jabil.com" },
  { rank: 144, company: "NRG Energy", domain: "nrg.com" },
  { rank: 145, company: "PBF Energy", domain: "pbfenergy.com" },
  { rank: 146, company: "Paccar", domain: "paccar.com" },
  { rank: 147, company: "Arrow Electronics", domain: "arrow.com" },
  { rank: 148, company: "Gilead Sciences", domain: "gilead.com" },
  { rank: 149, company: "Southern", domain: "southerncompany.com" },
  { rank: 150, company: "Capital One", domain: "capitalone.com" },
  { rank: 151, company: "Paramount", domain: "paramount.com" },
  { rank: 152, company: "Applied Materials", domain: "appliedmaterials.com" },
  { rank: 153, company: "CarMax", domain: "carmax.com" },
  { rank: 154, company: "AutoNation", domain: "autonation.com" },
  { rank: 155, company: "Hartford Insurance", domain: "thehartford.com" },
  { rank: 156, company: "Baker Hughes", domain: "bakerhughes.com" },
  { rank: 157, company: "Southwest Airlines", domain: "southwest.com" },
  { rank: 158, company: "Apollo Global Management", domain: "apollo.com" },
  { rank: 159, company: "Quanta Services", domain: "quantaservices.com" },
  { rank: 160, company: "American International", domain: "aig.com" },
  { rank: 161, company: "HF Sinclair", domain: "hfsinclair.com" },
  { rank: 162, company: "Occidental Petroleum", domain: "oxy.com" },
  { rank: 163, company: "Marsh & McLennan", domain: "marshmclennan.com" },
  { rank: 164, company: "NextEra Energy", domain: "nexteraenergy.com" },
  { rank: 165, company: "McDonald's", domain: "mcdonalds.com" },
  { rank: 166, company: "Booking.com", domain: "bookingholdings.com" },
  { rank: 167, company: "U.S. Bancorp", domain: "usbank.com" },
  { rank: 168, company: "Freeport-McMoRan", domain: "fcx.com" },
  { rank: 169, company: "Jones Lang LaSalle", domain: "jll.com" },
  { rank: 170, company: "Kraft Heinz", domain: "kraftheinzcompany.com" },
  { rank: 171, company: "Marriott International", domain: "marriott.com" },
  { rank: 172, company: "Constellation Energy", domain: "constellationenergy.com" },
  { rank: 173, company: "3M", domain: "3m.com" },
  { rank: 174, company: "Waste Management", domain: "wm.com" },
  { rank: 175, company: "PG&E", domain: "pgecorp.com" },
  { rank: 176, company: "Live Nation Entertainment", domain: "livenationentertainment.com" },
  { rank: 177, company: "Union Pacific", domain: "up.com" },
  { rank: 178, company: "Stryker", domain: "stryker.com" },
  { rank: 179, company: "International Paper", domain: "internationalpaper.com" },
  { rank: 180, company: "Exelon", domain: "exeloncorp.com" },
  { rank: 181, company: "Danaher", domain: "danaher.com" },
  { rank: 182, company: "Genuine Parts", domain: "genpt.com" },
  { rank: 183, company: "Block", domain: "block.xyz" },
  { rank: 184, company: "Adobe", domain: "adobe.com" },
  { rank: 185, company: "Sherwin-Williams", domain: "sherwin-williams.com" },
  { rank: 186, company: "Lear", domain: "lear.com" },
  { rank: 187, company: "WESCO International", domain: "wesco.com" },
  { rank: 188, company: "Charles Schwab", domain: "aboutschwab.com" },
  { rank: 189, company: "BlackRock", domain: "blackrock.com" },
  { rank: 190, company: "Macy's", domain: "macysinc.com" },
  { rank: 191, company: "EOG Resources", domain: "eogresources.com" },
  { rank: 192, company: "1 Automotive", domain: "group1auto.com" },
  { rank: 193, company: "Avnet", domain: "avnet.com" },
  { rank: 194, company: "Reinsurance of America", domain: "rgare.com" },
  { rank: 195, company: "KKR", domain: "kkr.com" },
  { rank: 196, company: "Halliburton", domain: "halliburton.com" },
  { rank: 197, company: "CDW", domain: "cdw.com" },
  { rank: 198, company: "Carrier Global", domain: "carrier.com" },
  { rank: 199, company: "Ross Stores", domain: "rossstores.com" },
  { rank: 200, company: "Becton Dickinson", domain: "bd.com" },
  { rank: 201, company: "PNC", domain: "pnc.com" },
  { rank: 202, company: "L3Harris Technologies", domain: "l3harris.com" },
  { rank: 203, company: "Newmont", domain: "newmont.com" },
  { rank: 204, company: "American Family Insurance", domain: "amfam.com" },
  { rank: 205, company: "American Electric Power", domain: "aep.com" },
  { rank: 206, company: "BJ's Wholesale Club", domain: "bjs.com" },
  { rank: 207, company: "Fiserv", domain: "fiserv.com" },
  { rank: 208, company: "Super Micro Computer", domain: "supermicro.com" },
  { rank: 209, company: "Amphenol", domain: "amphenol.com" },
  { rank: 210, company: "Automatic Data Processing", domain: "adp.com" },
  { rank: 211, company: "Cognizant Technology", domain: "cognizant.com" },
  { rank: 212, company: "Tenet Healthcare", domain: "tenethealth.com" },
  { rank: 213, company: "GE HealthCare Technologies", domain: "gehealthcare.com" },
  { rank: 214, company: "Altria", domain: "altria.com" },
  { rank: 215, company: "Colgate-Palmolive", domain: "colgatepalmolive.com" },
  { rank: 216, company: "Parker-Hannifin", domain: "parker.com" },
  { rank: 217, company: "Bank of New York", domain: "bny.com" },
  { rank: 218, company: "Kimberly-Clark", domain: "kimberly-clark.com" },
  { rank: 219, company: "Lam Research", domain: "lamresearch.com" },
  { rank: 220, company: "Intuit", domain: "intuit.com" },
  { rank: 221, company: "Boston Scientific", domain: "bostonscientific.com" },
  { rank: 222, company: "AutoZone", domain: "autozone.com" },
  { rank: 223, company: "General Mills", domain: "generalmills.com" },
  { rank: 224, company: "Dollar Tree", domain: "dollartree.com" },
  { rank: 225, company: "Cheniere Energy", domain: "cheniere.com" },
  { rank: 226, company: "Cleveland-Cliffs", domain: "clevelandcliffs.com" },
  { rank: 227, company: "Ameriprise Financial", domain: "ameriprise.com" },
  { rank: 228, company: "Aramark", domain: "aramark.com" },
  { rank: 229, company: "Lincoln National", domain: "lincolnfinancial.com" },
  { rank: 230, company: "Corebridge Financial", domain: "corebridgefinancial.com" },
  { rank: 231, company: "Goodyear Tire & Rubber", domain: "goodyear.com" },
  { rank: 232, company: "Truist Financial", domain: "truist.com" },
  { rank: 233, company: "Loews", domain: "loews.com" },
  { rank: 234, company: "Carvana", domain: "carvana.com" },
  { rank: 235, company: "Global Partners", domain: "globalp.com" },
  { rank: 236, company: "Edison International", domain: "edisoninvestor.com" },
  { rank: 237, company: "Emerson Electric", domain: "emerson.com" },
  { rank: 238, company: "Asbury Automotive", domain: "asburyauto.com" },
  { rank: 239, company: "W.W. Grainger", domain: "grainger.com" },
  { rank: 240, company: "Aflac", domain: "aflac.com" },
  { rank: 241, company: "Manpower", domain: "manpowergroup.com" },
  { rank: 242, company: "Steel Dynamics", domain: "steeldynamics.com" },
  { rank: 243, company: "Pulte", domain: "pultegroupinc.com" },
  { rank: 244, company: "Discover Financial", domain: "discover.com" },
  { rank: 245, company: "Corteva", domain: "corteva.com" },
  { rank: 246, company: "O'Reilly Automotive", domain: "oreillyauto.com" },
  { rank: 247, company: "Targa Resources", domain: "targaresources.com" },
  { rank: 248, company: "Leidos", domain: "leidos.com" },
  { rank: 249, company: "MGM Resorts International", domain: "mgmresorts.com" },
  { rank: 250, company: "Texas Instruments", domain: "ti.com" },
  { rank: 251, company: "Vistra", domain: "vistracorp.com" },
  { rank: 252, company: "Murphy USA", domain: "murphyusa.com" },
  { rank: 253, company: "Universal Health Services", domain: "uhs.com" },
  { rank: 254, company: "Casey's General Stores", domain: "caseys.com" },
  { rank: 255, company: "Peter Kiewit Sons'", domain: "kiewit.com" },
  { rank: 256, company: "Consolidated Edison", domain: "conedison.com" },
  { rank: 257, company: "Devon Energy", domain: "devonenergy.com" },
  { rank: 258, company: "C.H. Robinson Worldwide", domain: "chrobinson.com" },
  { rank: 259, company: "Republic Services", domain: "republicservices.com" },
  { rank: 260, company: "Guardian Life", domain: "guardianlife.com" },
  { rank: 261, company: "Fox", domain: "foxcorporation.com" },
  { rank: 262, company: "Kinder Morgan", domain: "kindermorgan.com" },
  { rank: 263, company: "Edward Jones", domain: "edwardjones.com" },
  { rank: 264, company: "EMCOR", domain: "emcorgroup.com" },
  { rank: 265, company: "Markel", domain: "mklgroup.com" },
  { rank: 266, company: "Land O'Lakes", domain: "landolakesinc.com" },
  { rank: 267, company: "Keurig Dr Pepper", domain: "keurigdrpepper.com" },
  { rank: 268, company: "AECOM", domain: "aecom.com" },
  { rank: 269, company: "Omnicom", domain: "omnicomgroup.com" },
  { rank: 270, company: "United Rentals", domain: "unitedrentals.com" },
  { rank: 271, company: "IQVIA", domain: "iqvia.com" },
  { rank: 272, company: "Ecolab", domain: "ecolab.com" },
  { rank: 273, company: "Illinois Tool Works", domain: "itw.com" },
  { rank: 274, company: "Auto-Owners Insurance", domain: "auto-owners.com" },
  { rank: 275, company: "Pacific Life", domain: "pacificlife.com" },
  { rank: 276, company: "Dominion Energy", domain: "dominionenergy.com" },
  { rank: 277, company: "Principal Financial", domain: "principal.com" },
  { rank: 278, company: "Kohl's", domain: "kohls.com" },
  { rank: 279, company: "PPG Industries", domain: "ppg.com" },
  { rank: 280, company: "Builders FirstSource", domain: "bldr.com" },
  { rank: 281, company: "Fluor", domain: "fluor.com" },
  { rank: 282, company: "Whirlpool", domain: "whirlpoolcorp.com" },
  { rank: 283, company: "Farmers Insurance Exchange", domain: "farmers.com" },
  { rank: 284, company: "Tractor Supply", domain: "tractorsupply.com" },
  { rank: 285, company: "Gap", domain: "gapinc.com" },
  { rank: 286, company: "EchoStar", domain: "echostar.com" },
  { rank: 287, company: "Sonic Automotive", domain: "sonicautomotive.com" },
  { rank: 288, company: "Stanley Black & Decker", domain: "stanleyblackanddecker.com" },
  { rank: 289, company: "LPL Financial", domain: "lpl.com" },
  { rank: 290, company: "Kyndryl", domain: "kyndryl.com" },
  { rank: 291, company: "Kenvue", domain: "kenvue.com" },
  { rank: 292, company: "S&P Global", domain: "spglobal.com" },
  { rank: 293, company: "Corning", domain: "corning.com" },
  { rank: 294, company: "Dick's Sporting Goods", domain: "dickssportinggoods.com" },
  { rank: 295, company: "DTE Energy", domain: "dteenergy.com" },
  { rank: 296, company: "W.R. Berkley", domain: "berkley.com" },
  { rank: 297, company: "Diamondback Energy", domain: "diamondbackenergy.com" },
  { rank: 298, company: "Mutual of Omaha Insurance", domain: "mutualofomaha.com" },
  { rank: 299, company: "Nordstrom", domain: "nordstrom.com" },
  { rank: 300, company: "Estée Lauder", domain: "elcompanies.com" },
  { rank: 301, company: "Expedia", domain: "expediagroup.com" },
  { rank: 302, company: "Otis Worldwide", domain: "otis.com" },
  { rank: 303, company: "FirstEnergy", domain: "firstenergycorp.com" },
  { rank: 304, company: "Regeneron Pharmaceuticals", domain: "regeneron.com" },
  { rank: 305, company: "Textron", domain: "textron.com" },
  { rank: 306, company: "Xcel Energy", domain: "xcelenergy.com" },
  { rank: 307, company: "BorgWarner", domain: "borgwarner.com" },
  { rank: 308, company: "Alaska Air", domain: "alaskaair.com" },
  { rank: 309, company: "Viatris", domain: "viatris.com" },
  { rank: 310, company: "CSX", domain: "csx.com" },
  { rank: 311, company: "LKQ", domain: "lkqcorp.com" },
  { rank: 312, company: "Fidelity National Financial", domain: "fnf.com" },
  { rank: 313, company: "Raymond James Financial", domain: "raymondjames.com" },
  { rank: 314, company: "Reliance", domain: "reliance.com" },
  { rank: 315, company: "Labcorp", domain: "labcorp.com" },
  { rank: 316, company: "Western & Southern Financial", domain: "westernsouthern.com" },
  { rank: 317, company: "MasTec", domain: "mastec.com" },
  { rank: 318, company: "Sempra", domain: "sempra.com" },
  { rank: 319, company: "State Street", domain: "statestreet.com" },
  { rank: 320, company: "United States Steel", domain: "ussteel.com" },
  { rank: 321, company: "DaVita", domain: "davita.com" },
  { rank: 322, company: "BrightSpring Health Services", domain: "brightspringhealth.com" },
  { rank: 323, company: "Erie Insurance", domain: "erieinsurance.com" },
  { rank: 324, company: "Eversource Energy", domain: "eversource.com" },
  { rank: 325, company: "Unum", domain: "unum.com" },
  { rank: 326, company: "Henry Schein", domain: "henryschein.com" },
  { rank: 327, company: "GXO Logistics", domain: "gxo.com" },
  { rank: 328, company: "Alcoa", domain: "alcoa.com" },
  { rank: 329, company: "DuPont", domain: "dupont.com" },
  { rank: 330, company: "Blackstone", domain: "blackstone.com" },
  { rank: 331, company: "Entergy", domain: "entergy.com" },
  { rank: 332, company: "DXC Technology", domain: "dxc.technology" },
  { rank: 333, company: "Lumen Technologies", domain: "lumen.com" },
  { rank: 334, company: "Ball", domain: "ball.com" },
  { rank: 335, company: "Ryder System", domain: "ryder.com" },
  { rank: 336, company: "Kellanova", domain: "kellanova.com" },
  { rank: 337, company: "ServiceNow", domain: "servicenow.com" },
  { rank: 338, company: "Community Health Systems", domain: "chs.net" },
  { rank: 339, company: "DoorDash", domain: "doordash.com" },
  { rank: 340, company: "Chewy", domain: "chewy.com" },
  { rank: 341, company: "Assurant", domain: "assurant.com" },
  { rank: 342, company: "KLA", domain: "kla.com" },
  { rank: 343, company: "Darden Restaurants", domain: "darden.com" },
  { rank: 344, company: "Las Vegas Sands", domain: "sands.com" },
  { rank: 345, company: "Wayfair", domain: "wayfair.com" },
  { rank: 346, company: "Norfolk Southern", domain: "norfolksouthern.com" },
  { rank: 347, company: "Equitable", domain: "equitableholdings.com" },
  { rank: 348, company: "Crown", domain: "crowncork.com" },
  { rank: 349, company: "Hormel Foods", domain: "hormelfoods.com" },
  { rank: 350, company: "AES", domain: "aes.com" },
  { rank: 351, company: "Arthur J. Gallagher", domain: "ajg.com" },
  { rank: 352, company: "Cincinnati Financial", domain: "cinfin.com" },
  { rank: 353, company: "J.B. Hunt Transport Services", domain: "jbhunt.com" },
  { rank: 354, company: "Air Products & Chemicals", domain: "airproducts.com" },
  { rank: 355, company: "Jacobs Solutions", domain: "jacobs.com" },
  { rank: 356, company: "Huntington Ingalls Industries", domain: "hii.com" },
  { rank: 357, company: "Hess", domain: "hess.com" },
  { rank: 358, company: "Ulta Beauty", domain: "ulta.com" },
  { rank: 359, company: "Airbnb", domain: "airbnb.com" },
  { rank: 360, company: "Mosaic", domain: "mosaicco.com" },
  { rank: 361, company: "Chipotle Mexican Grill", domain: "chipotle.com" },
  { rank: 362, company: "Vertex Pharmaceuticals", domain: "vrtx.com" },
  { rank: 363, company: "Public Service Enterprise", domain: "pseg.com" },
  { rank: 364, company: "Booz Allen Hamilton", domain: "boozallen.com" },
  { rank: 365, company: "Avis Budget", domain: "avisbudgetgroup.com" },
  { rank: 366, company: "Owens Corning", domain: "owenscorning.com" },
  { rank: 367, company: "Graybar Electric", domain: "graybar.com" },
  { rank: 368, company: "Andersons", domain: "andersonsinc.com" },
  { rank: 369, company: "Williams", domain: "williams.com" },
  { rank: 370, company: "Berry Global", domain: "berryglobal.com" },
  { rank: 371, company: "Yum China", domain: "yumchina.com" },
  { rank: 372, company: "Hershey", domain: "thehersheycompany.com" },
  { rank: 373, company: "Westlake", domain: "westlake.com" },
  { rank: 374, company: "Conagra Brands", domain: "conagrabrands.com" },
  { rank: 375, company: "Caesars Entertainment", domain: "caesars.com" },
  { rank: 376, company: "Motorola Solutions", domain: "motorolasolutions.com" },
  { rank: 377, company: "Oscar Health", domain: "hioscar.com" },
  { rank: 378, company: "Molson Coors Beverage", domain: "molsoncoors.com" },
  { rank: 379, company: "Burlington Stores", domain: "burlingtoninvestors.com" },
  { rank: 380, company: "Expeditors International of Washington", domain: "expeditors.com" },
  { rank: 381, company: "International Flavors & Fragrances", domain: "iff.com" },
  { rank: 382, company: "Baxter International", domain: "baxter.com" },
  { rank: 383, company: "Analog Devices", domain: "analog.com" },
  { rank: 384, company: "Hilton", domain: "hilton.com" },
  { rank: 385, company: "Toll Brothers", domain: "tollbrothers.com" },
  { rank: 386, company: "Thrivent Financial for Lutherans", domain: "thrivent.com" },
  { rank: 387, company: "Quest Diagnostics", domain: "questdiagnostics.com" },
  { rank: 388, company: "Interpublic", domain: "interpublic.com" },
  { rank: 389, company: "Westinghouse Air Brake Technologies", domain: "wabteccorp.com" },
  { rank: 390, company: "Owens & Minor", domain: "owens-minor.com" },
  { rank: 391, company: "Mohawk Industries", domain: "mohawkind.com" },
  { rank: 392, company: "Ebay", domain: "ebay.com" },
  { rank: 393, company: "Delek US", domain: "delekus.com" },
  { rank: 394, company: "NVR", domain: "nvrinc.com" },
  { rank: 395, company: "Cintas", domain: "cintas.com" },
  { rank: 396, company: "Ally Financial", domain: "ally.com" },
  { rank: 397, company: "Lululemon athletica", domain: "lululemon.com" },
  { rank: 398, company: "A-Mark Precious Metals", domain: "amark.com" },
  { rank: 399, company: "Fidelity National Information", domain: "fisglobal.com" },
  { rank: 400, company: "American Tower", domain: "americantower.com" },
  { rank: 401, company: "FM", domain: "fm.com" },
  { rank: 402, company: "Autoliv", domain: "autoliv.com" },
  { rank: 403, company: "Oshkosh", domain: "oshkoshcorp.com" },
  { rank: 404, company: "Campbell's", domain: "thecampbellscompany.com" },
  { rank: 405, company: "Western Digital", domain: "westerndigital.com" },
  { rank: 406, company: "Global Payments", domain: "globalpaymentsinc.com" },
  { rank: 407, company: "Biogen", domain: "biogen.com" },
  { rank: 408, company: "AGCO", domain: "agcocorp.com" },
  { rank: 409, company: "Dana", domain: "dana.com" },
  { rank: 410, company: "Welltower", domain: "welltower.com" },
  { rank: 411, company: "THOR Industries", domain: "thorindustries.com" },
  { rank: 412, company: "Seaboard", domain: "seaboardcorp.com" },
  { rank: 413, company: "Intercontinental Exchange", domain: "ice.com" },
  { rank: 414, company: "Concentrix", domain: "concentrix.com" },
  { rank: 415, company: "Celanese", domain: "celanese.com" },
  { rank: 416, company: "Vertiv", domain: "vertiv.com" },
  { rank: 417, company: "Synchrony Financial", domain: "synchrony.com" },
  { rank: 418, company: "Constellation Brands", domain: "cbrands.com" },
  { rank: 419, company: "Intuitive Surgical", domain: "intuitive.com" },
  { rank: 420, company: "Palo Alto Networks", domain: "paloaltonetworks.com" },
  { rank: 421, company: "WEC Energy", domain: "wecenergygroup.com" },
  { rank: 422, company: "VF", domain: "vfc.com" },
  { rank: 423, company: "SpartanNash", domain: "spartannash.com" },
  { rank: 424, company: "QVC", domain: "qvcgrp.com" },
  { rank: 425, company: "Ace Hardware", domain: "acehardware.com" },
  { rank: 426, company: "Zoetis", domain: "zoetis.com" },
  { rank: 427, company: "APA", domain: "apacorp.com" },
  { rank: 428, company: "Skechers U.S.A.", domain: "skechers.com" },
  { rank: 429, company: "Icahn Enterprises", domain: "ielp.com" },
  { rank: 430, company: "Workday", domain: "workday.com" },
  { rank: 431, company: "CenterPoint Energy", domain: "centerpointenergy.com" },
  { rank: 432, company: "JetBlue Airways", domain: "jetblue.com" },
  { rank: 433, company: "Prologis", domain: "prologis.com" },
  { rank: 434, company: "M&T Bank", domain: "mtb.com" },
  { rank: 435, company: "Equinix", domain: "equinix.com" },
  { rank: 436, company: "Eastman Chemical", domain: "eastman.com" },
  { rank: 437, company: "Altice USA", domain: "alticeusa.com" },
  { rank: 438, company: "PPL", domain: "pplweb.com" },
  { rank: 439, company: "First Citizens BancShares", domain: "firstcitizens.com" },
  { rank: 440, company: "Xylem", domain: "xylem.com" },
  { rank: 441, company: "CACI International", domain: "caci.com" },
  { rank: 442, company: "TransDigm", domain: "transdigm.com" },
  { rank: 443, company: "PVH", domain: "pvh.com" },
  { rank: 444, company: "Ovintiv", domain: "ovintiv.com" },
  { rank: 445, company: "NOV", domain: "nov.com" },
  { rank: 446, company: "Avery Dennison", domain: "averydennison.com" },
  { rank: 447, company: "Franklin Resources", domain: "franklinresources.com" },
  { rank: 448, company: "Packaging Corp. of America", domain: "packagingcorp.com" },
  { rank: 449, company: "J.M. Smucker", domain: "jmsmucker.com" },
  { rank: 450, company: "Old Republic International", domain: "oldrepublic.com" },
  { rank: 451, company: "Sprouts Farmers Market", domain: "sprouts.com" },
  { rank: 452, company: "ABM Industries", domain: "abm.com" },
  { rank: 453, company: "Advance Auto Parts", domain: "advanceautoparts.com" },
  { rank: 454, company: "Graphic Packaging", domain: "graphicpkg.com" },
  { rank: 455, company: "Sirius XM", domain: "siriusxm.com" },
  { rank: 456, company: "Hertz", domain: "hertz.com" },
  { rank: 457, company: "Jefferies Financial", domain: "jefferies.com" },
  { rank: 458, company: "News Corp.", domain: "newscorp.com" },
  { rank: 459, company: "Solventum", domain: "solventum.com" },
  { rank: 460, company: "Taylor Morrison Home", domain: "taylormorrison.com" },
  { rank: 461, company: "Rockwell Automation", domain: "rockwellautomation.com" },
  { rank: 462, company: "CMS Energy", domain: "cmsenergy.com" },
  { rank: 463, company: "Insight Enterprises", domain: "insight.com" },
  { rank: 464, company: "Securian Financial", domain: "securian.com" },
  { rank: 465, company: "Post", domain: "postholdings.com" },
  { rank: 466, company: "Fifth Third Bancorp", domain: "53.com" },
  { rank: 467, company: "Sanmina", domain: "sanmina.com" },
  { rank: 468, company: "Voya Financial", domain: "voya.com" },
  { rank: 469, company: "XPO", domain: "xpo.com" },
  { rank: 470, company: "Yum Brands", domain: "yum.com" },
  { rank: 471, company: "KBR", domain: "kbr.com" },
  { rank: 472, company: "American Financial", domain: "afginc.com" },
  { rank: 473, company: "Zimmer Biomet", domain: "zimmerbiomet.com" },
  { rank: 474, company: "Fastenal", domain: "fastenal.com" },
  { rank: 475, company: "Foot Locker", domain: "footlocker.com" },
  { rank: 476, company: "Monster Beverage", domain: "monsterbevcorp.com" },
  { rank: 477, company: "Howmet Aerospace", domain: "howmet.com" },
  { rank: 478, company: "Northern Trust", domain: "northerntrust.com" },
  { rank: 479, company: "Dover", domain: "dovercorporation.com" },
  { rank: 480, company: "Williams-Sonoma", domain: "williams-sonomainc.com" },
  { rank: 481, company: "ARKO", domain: "arkocorp.com" },
  { rank: 482, company: "Vulcan Materials", domain: "vulcanmaterials.com" },
  { rank: 483, company: "Regions Financial", domain: "regions.com" },
  { rank: 484, company: "Commercial Metals", domain: "cmc.com" },
  { rank: 485, company: "Core & Main", domain: "coreandmain.com" },
  { rank: 486, company: "Rush Enterprises", domain: "rushenterprises.com" },
  { rank: 487, company: "Microchip Technology", domain: "microchip.com" },
  { rank: 488, company: "Masco", domain: "masco.com" },
  { rank: 489, company: "Interactive Brokers", domain: "interactivebrokers.com" },
  { rank: 490, company: "Huntington Bancshares", domain: "huntington.com" },
  { rank: 491, company: "Endeavor", domain: "endeavorco.com" },
  { rank: 492, company: "Par Pacific", domain: "parpacific.com" },
  { rank: 493, company: "Citizens Financial", domain: "citizensbank.com" },
  { rank: 494, company: "Watsco", domain: "watsco.com" },
  { rank: 495, company: "Science Applications International", domain: "saic.com" },
  { rank: 496, company: "Electronic Arts", domain: "ea.com" },
  { rank: 497, company: "Newell Brands", domain: "newellbrands.com" },
  { rank: 498, company: "Ingredion", domain: "ingredion.com" },
  { rank: 499, company: "KeyCorp", domain: "key.com" },
  { rank: 500, company: "QXO Building Products", domain: "qxo.com" },
];

// ---- Pure helpers: no network, no I/O. ----
// A row only ever carries a score that came from a real saved lookup.

export type Fortune500Lookup = {
  domain: string;
  name: string | null;
  logo: string | null;
  score: number | null;
  rawScore?: number | null;
  unranked?: boolean;
  incomplete: boolean | null;
  scored_at: string | null;
  method_version?: string | null;
  control_filing?: string | null;
};

export type Fortune500QueueEntry = { domain: string; status: string };

export type Fortune500Status = "scored" | "incomplete" | "queued" | "failed" | "pending";

export type Fortune500Row = {
  rank: number;
  company: string;
  domain: string;
  status: Fortune500Status;
  name: string;
  logo: string | null;
  score: number | null;
  rawScore?: number | null;
  unranked?: boolean;
  scoredAt: string | null;
  limitedEvidence?: boolean;
};

export type Fortune500Coverage = {
  total: number;
  scored: number;
  incomplete: number;
  queued: number;
  failed: number;
  pending: number;
};

export type Fortune500Data = {
  coverage: Fortune500Coverage;
  rows: Fortune500Row[];
  maxRank: number;
};

export const FORTUNE_500_MAX_RANK_DEFAULT = 500;

export function fortune500MaxRank(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return FORTUNE_500_MAX_RANK_DEFAULT;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) return FORTUNE_500_MAX_RANK_DEFAULT;
  return Math.min(value, FORTUNE_500.length);
}

export function fortune500Scope(maxRank: number): Fortune500Company[] {
  return FORTUNE_500.filter((company) => company.rank <= maxRank).sort((a, b) => a.rank - b.rank);
}

export function buildFortune500Rows(
  scope: readonly Fortune500Company[],
  lookups: readonly Fortune500Lookup[],
  queue: readonly Fortune500QueueEntry[],
): Fortune500Row[] {
  const lookupByDomain = new Map(lookups.map((row) => [row.domain, row]));
  const statusByDomain = new Map(queue.map((row) => [row.domain, row.status]));

  return [...scope]
    .sort((a, b) => a.rank - b.rank)
    .map((company) => {
      const lookup = lookupByDomain.get(company.domain);
      const complete =
        lookup?.incomplete === false &&
        typeof lookup.score === "number" &&
        Number.isFinite(lookup.score);
      const queued = statusByDomain.get(company.domain);
      const status: Fortune500Status = lookup
        ? complete
          ? "scored"
          : "incomplete"
        : queued === "queued" || queued === "running"
          ? "queued"
          : queued === "failed"
            ? "failed"
            : "pending";

      return {
        rank: company.rank,
        company: company.company,
        domain: company.domain,
        status,
        name: lookup?.name || company.company,
        logo: lookup?.logo ?? null,
        score: complete ? lookup!.score : null,
        ...(complete && lookup?.rawScore != null ? { rawScore: lookup.rawScore } : {}),
        scoredAt: lookup?.scored_at ?? null,
        ...(lookup?.unranked ? { unranked: true } : {}),
        ...(lookup?.control_filing ? { limitedEvidence: true } : {}),
      };
    });
}

export function fortune500Coverage(rows: readonly Fortune500Row[]): Fortune500Coverage {
  const coverage: Fortune500Coverage = {
    total: rows.length,
    scored: 0,
    incomplete: 0,
    queued: 0,
    failed: 0,
    pending: 0,
  };
  for (const row of rows) coverage[row.status] += 1;
  return coverage;
}

export function fortune500AverageScore(rows: readonly Fortune500Row[]): number | null {
  const scores = rows
    .filter((row) => row.status === "scored" && typeof row.score === "number")
    .map((row) => row.score!);
  if (!scores.length) return null;
  return Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length);
}

// Companies with no saved result and nothing in the queue, biggest first.
export function fortune500ToQueue(rows: readonly Fortune500Row[]): string[] {
  return rows
    .filter((row) => row.status === "pending")
    .sort((a, b) => a.rank - b.rank)
    .map((row) => row.domain);
}

/**
 * Domains in scope whose saved lookup predates `currentMethodVersion` and whose
 * `score_queue` status is neither queued, running, nor failed.
 */
export function fortune500StaleToRequeue(
  scope: readonly Fortune500Company[],
  lookups: readonly Fortune500Lookup[],
  queue: readonly Fortune500QueueEntry[],
  currentMethodVersion: string,
): string[] {
  const lookupByDomain = new Map(lookups.map((row) => [row.domain, row]));
  const statusByDomain = new Map(queue.map((row) => [row.domain, row.status]));

  return [...scope]
    .sort((a, b) => a.rank - b.rank)
    .filter((company) => {
      const lookup = lookupByDomain.get(company.domain);
      if (!lookup || canReuseMethod(lookup.method_version, currentMethodVersion)) return false;
      const queued = statusByDomain.get(company.domain);
      return queued !== "queued" && queued !== "running" && queued !== "failed";
    })
    .map((company) => company.domain);
}

export type Fortune500Sort = "rank" | "freshest" | "cooked";

export function filterAndSortFortune500(
  rows: readonly Fortune500Row[],
  query: string,
  sort: Fortune500Sort,
): Fortune500Row[] {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? rows.filter(
        (row) =>
          row.company.toLowerCase().includes(q) ||
          row.name.toLowerCase().includes(q) ||
          row.domain.toLowerCase().includes(q) ||
          `#${row.rank}`.includes(q),
      )
    : [...rows];
  if (sort === "rank") return filtered.sort((a, b) => a.rank - b.rank);
  return filtered.sort((a, b) => {
    if (a.score === null && b.score === null) return a.rank - b.rank;
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    const diff = sort === "freshest" ? compareRankedScores(a, b) : compareRankedScores(b, a);
    return diff !== 0 ? diff : a.rank - b.rank;
  });
}
