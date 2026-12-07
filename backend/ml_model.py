import numpy as np

class SentimentModel:
    def __init__(self):
        # 模擬一個簡單的關鍵字情緒評分系統 (代替真實的 BERT/Scikit-learn 模型)
        self.positive_words = ["好吃", "推薦", "神", "必吃", "讚", "美味"]
        self.negative_words = ["難吃", "貴", "雷", "態度差", "地雷", "噁心"]

    def analyze_reviews(self, reviews: list[str]) -> float:
        if not reviews:
            return 50.0 # 預設分數
            
        total_score = 0
        for review in reviews:
            score = 50 # 基礎分
            for word in self.positive_words:
                if word in review:
                    score += 15
            for word in self.negative_words:
                if word in review:
                    score -= 20
            total_score += max(0, min(100, score)) # 限制在 0-100 之間
            
        return round(total_score / len(reviews), 1)

    def extract_features(self, name: str) -> dict:
        # 模擬根據餐廳名字萃取雷達圖特徵 (CP值, 美味度, 服務, 環境, 排隊)
        np.random.seed(hash(name) % (2**32 - 1))
        return {
            "cp_value": np.random.randint(6, 10),
            "taste": np.random.randint(7, 10),
            "service": np.random.randint(5, 10),
            "environment": np.random.randint(5, 10),
            "waiting_time": np.random.randint(3, 9)
        }

ml_engine = SentimentModel()
