"""Taiwan restaurant category & style-trait classifier (inspired by wardrobe-watch)."""
import re

CATEGORIES = ["日式", "中式", "泰式", "韓式", "火鍋", "西式", "咖啡廳", "綜合美食"]

# Ordered by specificity so exact dishes/brands win over generic tags.
CATEGORY_RULES = [
    ("火鍋", re.compile(
        r"火鍋|麻辣鍋|涮涮鍋|鍋物|石頭鍋|壽喜燒|薑母鴨|羊肉爐|酸菜魚|個人鍋|臭臭鍋|鴛鴦鍋|小火鍋|鍋燒"
        r"|詹記|橘色|撈王|辛殿|築間|錢都|石二鍋|肉多多|海底撈|和牛涮|青花驕|老四川|鼎王|無老鍋|馬辣|聚日式鍋物",
        re.IGNORECASE,
    )),
    ("泰式", re.compile(
        r"泰式|泰國|泰味|泰廚|泰北|泰南|打拋|月亮蝦餅|椒麻雞|冬蔭|酸辣湯"
        r"|瓦城|非常泰|NARA|頌丹樂|帕泰|饗泰多|湄南|清邁|曼谷|大心",
        re.IGNORECASE,
    )),
    ("韓式", re.compile(
        r"韓式|韓國|韓味|韓食|韓鍋|部隊鍋|豆腐鍋|銅盤|石鍋拌飯|韓燒|韓式烤肉|韓式炸雞|洋釀|年糕|紫菜包飯|參雞湯"
        r"|起家雞|娘子韓食|涓豆腐|兩餐|Honey\s*Pig|姜滿堂|北村豆腐家|新村站著吃|本家燒肉|bb\.q|NENE\s*CHICKEN",
        re.IGNORECASE,
    )),
    ("日式", re.compile(
        r"日式|日本|拉麵|壽司|刺身|生魚片|居酒屋|丼飯|丼|燒肉|串燒|燒鳥|烏龍麵|蕎麥麵|豬排|咖哩|天婦羅|鐵板燒|定食|割烹|懷石|關東煮|章魚燒|大阪燒|文字燒|鰻魚飯|居酒屋|食堂"
        r"|一蘭|壽司郎|藏壽司|爭鮮|上引水產|勝博殿|杏子豬排|大戶屋|彌生軒|すき家|Sukiya|吉野家|松屋|丸龜|屯京|鷹流|鬼金棒|麵屋|屋馬|茶六|乾杯|碳佐麻里",
        re.IGNORECASE,
    )),
    ("中式", re.compile(
        r"台菜|中式|川菜|湘菜|粵菜|江浙|上海|北京|港式|港點|飲茶|茶餐廳|點心|小籠包|牛肉麵|魯肉飯|滷肉飯|肉燥飯|麵線|水餃|鍋貼|燒臘|烤鴨|熱炒|快炒|鵝肉|鴨肉|雞肉飯|排骨飯|控肉飯|便當|粥|麵館|麵店|麵攤|小吃|豆漿|油條|刈包|肉圓|臭豆腐|蚵仔煎|鹽酥雞|鹹酥雞|滷味|麵食|餃子|餛飩|炒飯|燴飯|米糕|油飯"
        r"|鼎泰豐|欣葉|金峰|龍都|添好運|點點心|林東芳|永康牛肉麵|春水堂|阜杭|八方雲集|四海遊龍|鬍鬚張|梁社漢|正忠排骨",
        re.IGNORECASE,
    )),
    ("西式", re.compile(
        r"義式|義大利麵|披薩|Pizza|牛排|Steak|漢堡|Burger|早午餐|Brunch|餐酒館|Bistro|法式|美式|歐式|西班牙|墨西哥|西餐|焗烤|燉飯|潛艇堡|三明治|貝果|Bagel|炸雞|薯條|沙拉|Pasta|Grill|Kitchen|Tavern|Pub|Bar"
        r"|麥當勞|肯德基|摩斯|漢堡王|必勝客|達美樂|Subway|TGI|王品|西堤|陶板屋|夏慕尼|教父牛排|茹絲葵|貳樓|樂子|金色三麥|薄多義|古拉爵",
        re.IGNORECASE,
    )),
    ("咖啡廳", re.compile(
        r"咖啡|Coffee|Cafe|Café|Espresso|Roaster|甜點|Dessert|烘焙|Bakery|麵包|蛋糕|Cake|下午茶|茶館|茶屋|茶飲|手搖|飲料|冰店|刨冰|豆花|甜品|鬆餅|可頌|千層|抹茶|霜淇淋|冰淇淋|Gelato"
        r"|星巴克|Starbucks|路易莎|Louisa|cama|85度C|多那之|伯朗|丹堤|五十嵐|50嵐|迷客夏|清心|麻古|得正|可不可|龜記|一沐日",
        re.IGNORECASE,
    )),
]

CUISINE_TAG_MAP = [
    ("火鍋", ("hotpot", "hot_pot", "shabu", "sukiyaki")),
    ("泰式", ("thai",)),
    ("韓式", ("korean",)),
    ("日式", ("japanese", "sushi", "ramen", "izakaya", "udon", "soba", "tonkatsu", "yakitori", "curry", "teppanyaki")),
    ("中式", ("chinese", "taiwanese", "noodle", "dumpling", "dim_sum", "cantonese", "sichuan", "hong_kong")),
    ("西式", ("italian", "pizza", "burger", "american", "french", "steak", "western", "pasta", "mexican", "spanish", "brunch", "sandwich")),
    ("咖啡廳", ("coffee", "cafe", "bakery", "dessert", "cake", "tea", "ice_cream", "bubble_tea")),
]

STYLE_TRAITS = [
    ("拉麵", re.compile(r"拉麵|麵屋|一蘭|屯京|鬼金棒", re.IGNORECASE)),
    ("壽司生魚片", re.compile(r"壽司|刺身|生魚片|水產|丼", re.IGNORECASE)),
    ("燒肉串燒", re.compile(r"燒肉|烤肉|串燒|燒鳥|居酒屋|乾杯|屋馬|茶六", re.IGNORECASE)),
    ("麻辣重口", re.compile(r"麻辣|川菜|湘菜|酸菜魚|椒麻|辣|打拋", re.IGNORECASE)),
    ("暖心鍋物", re.compile(r"火鍋|涮涮鍋|鍋物|石頭鍋|壽喜燒|鍋", re.IGNORECASE)),
    ("麵食水餃", re.compile(r"牛肉麵|麵線|水餃|鍋貼|麵館|麵店|烏龍麵|義大利麵", re.IGNORECASE)),
    ("飯類定食", re.compile(r"魯肉飯|滷肉飯|雞肉飯|排骨飯|烤鴨|燒臘|定食|咖哩|燉飯|炒飯", re.IGNORECASE)),
    ("港式點心", re.compile(r"港式|港點|飲茶|小籠包|點心|茶餐廳", re.IGNORECASE)),
    ("早午餐輕食", re.compile(r"早午餐|Brunch|三明治|貝果|沙拉|潛艇堡", re.IGNORECASE)),
    ("義式美式", re.compile(r"披薩|Pizza|義大利麵|漢堡|Burger|牛排|餐酒館|Bistro", re.IGNORECASE)),
    ("咖啡甜點", re.compile(r"咖啡|Coffee|Cafe|甜點|蛋糕|烘焙|下午茶|抹茶|冰|豆花", re.IGNORECASE)),
    ("在地小吃", re.compile(r"小吃|熱炒|快炒|豆漿|肉圓|臭豆腐|鹽酥雞|滷味|米糕", re.IGNORECASE)),
]


def classify_restaurant(name: str, tags: dict | None = None) -> str:
    """Classify a restaurant into one of the 8 standard categories using name priority + OSM tags."""
    tags = tags or {}
    name = (name or "").strip()

    # 1. Check name against ordered Taiwan-specific rules first
    for category, pattern in CATEGORY_RULES:
        if pattern.search(name):
            return category

    # 2. Fallback to OSM cuisine / amenity tags
    cuisine = str(tags.get("cuisine", "")).lower()
    amenity = str(tags.get("amenity", "")).lower()
    for category, keywords in CUISINE_TAG_MAP:
        if any(k in cuisine for k in keywords):
            return category

    if amenity == "cafe":
        return "咖啡廳"

    return "綜合美食"


def extract_style_traits(name: str, category: str = "") -> list[str]:
    """Extract fine-grained culinary traits for explainable similarity matching."""
    text = f"{name or ''} {category or ''}"
    return [label for label, pattern in STYLE_TRAITS if pattern.search(text)]
