"""依店名與 OSM 的 cuisine 標籤，把店分到台灣人習慣的類別，並找出細部特色。

判斷順序（先中先贏）：
    1. NAME_RULES   店名裡夠明確的關鍵字或品牌（「三媽臭臭鍋」就算標成台式，也該歸火鍋）
    2. CUISINE_RULES OSM 上有人填的 cuisine 標籤
    3. WEAK_RULES   有參考價值、但單看店名會誤判的字（「鐵板燒」「咖哩」「上海」…），
                    只有在 OSM 沒填料理時才拿來猜
    4. amenity=cafe → 咖啡廳、ice_cream → 飲料甜點，其餘 → 綜合美食

「食堂」刻意不當成日式：台灣叫「某某食堂」的多半是小吃店，也有韓式的。
"""
import re

CATEGORIES = ["早餐", "中式", "日式", "韓式", "泰式", "越式", "火鍋", "西式", "咖啡廳", "飲料甜點", "素食", "綜合美食"]


def _rx(pattern: str) -> re.Pattern:
    """規則裡的 \\b 是「英文單字邊界」：前後不能再接英文字母。

    不能直接用正規表示式內建的 \\b——Python 把中文字也算成「字」，
    「玩麵PASTA」的「麵」和「P」之間就不算邊界，\\bpasta 會對不到。
    """
    pattern = re.sub(r"\\b(?=[^|)])", "(?<![A-Za-z])", pattern)  # 單字開頭
    pattern = pattern.replace("\\b", "(?![A-Za-z])")              # 單字結尾
    return re.compile(pattern, re.IGNORECASE)


# 英文一律加 \b，不然「Bar」會命中 Barista、「Nara」會命中 Narakas
NAME_RULES = [
    # 義大利麵要排在「麵屋」「麵館」「麵食」前面，否則「義大利麵屋」會變日式、「義大利麵館」會變中式
    ("西式", _rx(r"義大利麵|義麵|義大利餐|披薩|比薩|\bpizz|\bpasta\b|\bpizzeria\b")),
    ("火鍋", _rx(
        r"火鍋|麻辣鍋|涮涮|鍋物|石頭鍋|壽喜燒|薑母鴨|羊肉爐|酸菜魚|個人鍋|臭臭鍋|鴛鴦鍋|麻辣燙|酸菜白肉|窯燒鍋|鍋聖"
        r"|詹記麻辣|撈王|辛殿|築間|錢都|石二鍋|肉多多|海底撈|和牛涮|青花驕|老四川|鼎王|無老鍋|馬辣|這一鍋|老先覺|大呼過癮"
        r"|(?<![砂沙石腐隊韓糕燒])鍋$")),
    ("早餐", _rx(
        r"早餐|早點|早午餐|晨間|豆漿|飯[糰団]|蛋餅|吐司|美而美|美芝城|麥味登|拉亞漢堡|弘爺|呷尚[寶宝]|東方美|早安"
        r"|\bq\s?burger|\bbrunch\b|\bbreakfast\b")),
    ("韓式", _rx(
        r"韓式|韓國|韓味|韓食|韓鍋|韓定食|部隊鍋|豆腐鍋|銅盤|石鍋拌飯|韓燒|洋釀|辣炒年糕|年糕鍋|紫菜包飯|[參蔘]雞湯|首爾|明洞"
        r"|起家雞|娘子韓食|涓豆腐|^兩餐|姜滿堂|北村豆腐家|新村站著吃|本家燒肉|\bhoney\s*pig\b|\bbb\.q\b|\bnene\s*chicken\b")),
    ("泰式", _rx(
        r"泰式|泰國|泰味|泰廚|泰北|泰南|泰緬|打拋|月亮蝦餅|椒麻雞|冬蔭|瓦城|非常泰|頌丹樂|帕泰|饗泰多|湄南|清邁|曼谷"
        r"|^大心(?!鹽烤)|\bnara\b|\bthai\b")),
    ("越式", _rx(r"越南|越式|越廚|西貢|河內|河粉|法國麵包.*越|\bpho\b|\bvietnam")),
    ("日式", _rx(
        r"日式|日本|(?<!蘭州)(?<!牛肉)(?<!山西)(?<!手工)拉麵|壽司|刺身|生魚片|居酒屋|丼|燒肉(?![飯粽圓粥])|串燒|燒鳥|烏龍麵"
        r"|蕎麥麵|豬排(?!飯?便當)|天婦羅|定食|割烹|懷石|關東煮|章魚燒|大阪燒|文字燒|鰻魚飯|和食|牛丼|炉端|爐端"
        r"|一蘭|爭鮮|上引水產|勝博殿|大戶屋|彌生軒|すき家|食其家|吉野家|^松屋|丸龜|屯京|鷹流|鬼金棒|麵屋|屋馬|茶六|乾杯|碳佐麻里|品田牧場|壹番屋"
        r"|\bsukiya\b|\bsushi\b|\bramen\b|\bizakaya\b|[ぁ-ゖァ-ヺ]{3,}")),
    ("西式", _rx(
        r"牛排|漢堡|餐酒館|小酒館|義式(?!.*(?:冰淇淋|咖啡))|法式(?!甜)|美式(?!咖啡)|歐式|德式|西班牙|墨西哥|西餐|焗烤|燉飯|潛艇堡|三明治|貝果|沙拉"
        r"|(?<!臭)薯條|炸雞(?!排)"
        r"|麥當勞|肯德基|摩斯|必勝客|達美樂|王品|西堤|陶板屋|夏慕尼|茹絲葵|貳樓|金色三麥|薄多義|古拉爵|頂呱呱|胖老爹|孫東寶"
        r"|\bsteak|\bburgers?\b|\bbistro\b|\bgrill\b|\btavern\b|\bgastropub\b|\bsubway\b|\btgi\b|\btaco|\bmcdonald|\bkfc\b")),
    ("素食", _rx(r"素食|蔬食|素菜|全素|純素|素坊|素館|齋|\bvegan\b|\bvegetarian\b")),
    ("飲料甜點", _rx(
        r"手搖|茶飲|飲料|冷飲|冰店|冰城|冰室|冰果|果汁|刨冰|剉冰|雪花冰|芋圓|豆花|仙草|甜點|甜品|甜食|蛋糕|鬆餅|可麗餅|千層|泡芙|甜甜圈"
        r"|冰淇淋|霜淇淋|雪糕|烘焙|麵包|紅豆餅|車輪餅|奶茶|紅茶(?!冰)|紅茶冰|青草茶|冬瓜茶|楊桃|燒仙草"
        r"|清心福全|^清心$|五十嵐|50嵐|迷客夏|麻古|^得正|可不可|龜記|一沐日|鮮茶道|茶湯會|大苑子|珍煮丹|老虎堂|萬波|^coco(?!.*(?:coffee|cafe|咖啡|壹番))"
        r"|\bgelato\b|\bdesserts?\b|\bbakery\b|\bcakes?\b|\bdonuts?\b|\bice\s?cream\b")),
    ("咖啡廳", _rx(
        r"咖啡|珈琲|星巴克|路易莎|85度C|多那之|伯朗|丹堤|怡客|下午茶|茶館|茶屋|茶坊"
        r"|\bcoffee|\bcaf[eé]|\bespresso\b|\broaster|\bstarbucks\b|\blouisa\b|\bcama\b|\bbarista")),
    ("中式", _rx(
        r"台菜|臺菜|中式|川菜|湘菜|粵菜|江浙|北京|港式|港點|飲茶|茶餐廳|小籠|湯包|生煎|煎包|包子|饅頭|燒餅|油餅|餡餅|抓餅|胡椒餅"
        r"|牛肉麵|刀削麵|炸醬麵|擔仔麵|切仔麵|意麵|乾麵|涼麵|陽春麵|蘭州拉麵|牛肉拉麵|手工拉麵|山西拉麵|麵線|米粉|冬粉|米苔目|粿仔|粄條|板條"
        r"|水餃|鍋貼|蒸餃|餃子|餛飩|扁食|麵食|麵館|麵店|麵攤|麵點"
        r"|[滷魯肉燥雞鴨鵝排骨控爌焢腳瓜]飯|燒肉飯|油飯|炒飯|燴飯|米糕|肉粽|碗粿|肉圓|飯包|便當|自助餐|快餐|簡餐|粥|清粥"
        r"|燒臘|烤鴨|鴨頭|鵝肉|鴨肉|羊肉(?!爐)|牛肉湯|牛雜|豬腳|排骨|雞排|[鹽鹹塩咸]酥[雞鸡]|鹹水雞|鹽水雞|香香雞|香酥雞|土雞|[甕桶窯]仔?雞"
        r"|魚丸|肉丸|貢丸|麵坊|麵舖|麵家|甜不辣|麻油雞|現炒|飯館"
        r"|熱炒|快炒|海產|海鮮|虱目魚|肉羹|魚羹|[魷花]枝羹|魷魚羹|土魠|蚵仔|臭豆腐|滷味|小吃|刈包|割包|油條|黑輪|天婦羅攤|客家"
        r"|鼎泰豐|欣葉|添好運|點點心|林東芳|春水堂|八方雲集|四海遊龍|鬍鬚張|梁社漢|正忠排骨|悟饕|繼光香香雞|三商巧福|大呼過癮")),
]

# OSM cuisine 值 → 類別。比對整個值，不做子字串比對（「steak」裡面有「tea」）。同一個值只能出現在一類
CUISINE_RULES = [
    ("火鍋", {"hotpot", "hot_pot", "shabu", "shabu-shabu", "shabu_shabu", "sukiyaki", "火鍋"}),
    ("韓式", {"korean", "korea", "korean_barbecue"}),
    ("泰式", {"thai", "thailand"}),
    ("越式", {"vietnamese", "vietnam", "pho"}),
    ("日式", {"japanese", "japanese_food", "sushi", "ramen", "izakaya", "udon", "soba", "tonkatsu", "katsudon", "yakitori",
              "yakiniku", "takoyaki", "donburi", "beef_bowl", "gyudon", "okonomiyaki", "日本料理", "日式料理"}),
    ("素食", {"vegetarian", "vegan", "素食", "蔬食"}),
    ("早餐", {"breakfast", "brunch", "早餐", "早餐店", "早午餐", "早點", "中西式早點"}),
    ("西式", {"italian", "pizza", "italian_pizza", "burger", "american", "french", "steak", "steak_house", "western", "pasta",
              "mexican", "tacos", "spanish", "sandwich", "german", "european", "mediterranean", "greek", "bistro", "diner",
              "fish_and_chips", "hot_dog", "bagel", "salad", "fried_chicken"}),
    ("飲料甜點", {"bubble_tea", "ice_cream", "shaved_ice", "dessert", "cake", "bakery", "bread", "donut", "doughnut", "crepe",
                  "waffle", "juice", "drinks", "drink", "beverages", "pastry", "frozen_yogurt", "tofupudding"}),
    ("咖啡廳", {"coffee_shop", "coffee", "cafe", "tea", "teahouse"}),
    ("中式", {"chinese", "taiwanese", "taiwan", "noodle", "noodles", "beef_noodle", "beef_noodles", "beef noodles", "dumpling",
              "dumplings", "dim_sum", "cantonese", "sichuan", "sichuanese", "hong_kong", "shanghai", "hakka", "loumei", "bento", "congee",
              "rice_dumpling", "rice_noodle", "thick_soup", "beef_soup", "savory_pancakes", "snack", "fried_food", "friture",
              "seafood", "regional", "local", "中式料理", "中式小吃", "中式小點", "台菜", "便當", "自助餐", "滷味", "小吃"}),
]
CUISINE_CATEGORY = {value: category for category, values in CUISINE_RULES for value in values}

# 這些料理沒有自己的類別，但要擋下後面的店名猜測（印度咖哩不是日式）
OTHER_CUISINES = {"indian", "nepalese", "indonesian", "malaysian", "singapore", "filipino", "burmese", "turkish", "kebab",
                  "middle_eastern", "arab", "lebanese", "persian", "russian", "tibetan", "african", "asian", "oriental",
                  "international", "fusion"}

WEAK_RULES = [
    ("日式", _rx(r"咖哩|豬排")),
    ("中式", _rx(r"鐵板燒|上海|點心|砂鍋|沙鍋|鍋燒|小館|家常|古早味|羹|麵$|^麵|肉飯|老店|[台臺]灣味|合菜|宴會|餐盒|辦桌|小菜")),
    ("西式", _rx(r"\bbar\b|\bpub\b|\bkitchen\b|廚坊|洋食|輕食|\bbbq\b")),
    ("飲料甜點", _rx(r"冰$|冰品|\btea\b|茶$")),
]

# 細部特色：只看店名，用來解釋「為什麼相似」
STYLE_TRAITS = [
    ("拉麵", _rx(r"(?<!蘭州)(?<!牛肉)(?<!山西)(?<!手工)拉麵|(?<!義大利)(?<!義)麵屋|一蘭|屯京|鬼金棒|\bramen\b")),
    ("壽司生魚片", _rx(r"壽司|刺身|生魚片|爭鮮|上引水產|\bsushi\b")),
    ("丼飯", _rx(r"丼|食其家|吉野家|すき家")),
    ("燒肉串燒", _rx(r"燒肉(?![飯粽圓粥])|烤肉|串燒|燒鳥|居酒屋|乾杯|屋馬|茶六")),
    ("麻辣重口", _rx(r"麻辣|川菜|湘菜|酸菜魚|椒麻|打拋|辣炒")),
    ("鍋物", _rx(r"火鍋|涮涮|鍋物|石頭鍋|壽喜燒|臭臭鍋|薑母鴨|羊肉爐|鍋$")),
    ("麵食水餃", _rx(r"牛肉麵|麵線|水餃|鍋貼|蒸餃|麵館|麵店|麵攤|麵食|刀削麵|意麵|乾麵|涼麵|八方雲集|四海遊龍")),
    ("飯類便當", _rx(r"[滷魯肉燥雞鴨鵝排骨控爌焢]飯|燒臘|便當|飯包|自助餐|定食|燉飯|炒飯|悟饕|梁社漢")),
    ("港式點心", _rx(r"港式|港點|飲茶|小籠|茶餐廳|點點心|添好運")),
    ("早午餐輕食", _rx(r"早午餐|三明治|貝果|沙拉|潛艇堡|\bbrunch\b")),
    ("傳統早點", _rx(r"豆漿|蛋餅|飯[糰団]|燒餅|油條|饅頭")),
    ("義大利麵披薩", _rx(r"披薩|比薩|義大利麵|義麵|\bpizz|\bpasta\b")),
    ("漢堡牛排", _rx(r"漢堡|牛排|\bburgers?\b|\bsteak")),
    ("炸物雞排", _rx(r"雞排|[鹽鹹塩咸]酥[雞鸡]|香香雞|炸雞|天婦羅")),
    ("咖啡", _rx(r"咖啡|珈琲|星巴克|路易莎|\bcoffee|\bcaf[eé]|\bcama\b")),
    ("手搖飲", _rx(r"手搖|茶飲|飲料|奶茶|清心福全|50嵐|五十嵐|迷客夏|麻古|可不可|龜記|一沐日|^得正|茶湯會|大苑子")),
    ("冰品甜點", _rx(r"冰店|冰城|冰果|刨冰|剉冰|冰淇淋|豆花|芋圓|甜點|蛋糕|鬆餅|甜品|烘焙|甜甜圈|紅豆餅|車輪餅")),
    ("海鮮", _rx(r"海鮮|海產|虱目魚|魷魚|蚵仔|土魠")),
    ("在地小吃", _rx(r"小吃|熱炒|快炒|肉圓|臭豆腐|滷味|米糕|碗粿|肉粽|肉羹|刈包|割包|黑輪|鴨頭")),
]

VEGETARIAN_NAME = _rx(r"素食|蔬食|素菜|全素|純素|素坊|素館|\bvegan\b|\bvegetarian\b")


def classify_restaurant(name: str, tags: dict | None = None) -> str:
    """回傳 CATEGORIES 其中之一。tags 只用到 cuisine 與 amenity。"""
    tags = tags or {}
    name = (name or "").strip()

    for category, pattern in NAME_RULES:
        if pattern.search(name):
            return category

    # 一家店可以填好幾種料理，寫在最前面的通常是主要的那一種
    cuisines = [c.strip().lower() for c in re.split(r"[;,]", str(tags.get("cuisine", ""))) if c.strip()]
    for cuisine in cuisines:
        if cuisine in CUISINE_CATEGORY:
            return CUISINE_CATEGORY[cuisine]
    if OTHER_CUISINES.intersection(cuisines):
        return "綜合美食"

    for category, pattern in WEAK_RULES:
        if pattern.search(name):
            return category

    return {"cafe": "咖啡廳", "ice_cream": "飲料甜點"}.get(tags.get("amenity"), "綜合美食")


def extract_style_traits(name: str) -> list[str]:
    """從店名看得出來的特色標籤，依 STYLE_TRAITS 的順序。"""
    return [label for label, pattern in STYLE_TRAITS if pattern.search(name or "")]


def looks_vegetarian(name: str) -> bool:
    """店名自己寫明是素食（「天慈素食」），就算 OSM 沒填 diet 標籤也算素食友善。"""
    return bool(VEGETARIAN_NAME.search(name or ""))
