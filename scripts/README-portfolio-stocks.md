# 포트폴리오 AI 진단 — 데이터 파이프라인

`portfolio-check.html`은 아래 두 JSON만 읽어 브라우저에서 계산합니다(서버·API 키·유료 서비스 없음).

| 파일 | 내용 |
| --- | --- |
| `data/portfolio-stocks.json` | 종목별 가격·1년 수익률·연 변동성·베타·배당수익률·월별 배당 분포·팩터 민감도 + 시장 평균 + 환율 |
| `data/portfolio-risk.json` | 수록 종목 간 주간 수익률 상관계수(상삼각, ×100 정수) — 포트폴리오 변동성 계산용 |

두 파일은 `scripts/update_portfolio_stocks.py`가 야후 파이낸스 실제 기록(yfinance, 무료)으로 만듭니다. 가짜·랜덤 값은 없습니다.

## 실행

```bash
python3 -m venv .venv && .venv/bin/pip install yfinance pandas numpy
.venv/bin/python scripts/update_portfolio_stocks.py            # data/ 갱신
.venv/bin/python scripts/update_portfolio_stocks.py --cache /tmp/yfcache   # 반복 실행 시 야후 요청 제한 회피
```

야후가 요청 제한(Too Many Requests)을 걸면 스크립트가 간격을 두고 재시도하고, **기존 종목을 하나라도 못 받으면 파일을 쓰지 않고 종료**합니다(불완전한 데이터 방지).
종목을 추가하려면 스크립트의 `EXTRA`에 한 줄을 넣고(국내 ETF는 `코드.KS`), 환노출·경제적 노출 지역이 다르면 `FX_OVERRIDE`·`REGION_OVERRIDE`에 적습니다.

## 지표 계산 방식

| 항목 | 방식 |
| --- | --- |
| price / priceDate | 최종 거래일 원본 종가(배당 미조정) |
| ret1y | 최근 1년 총수익률(배당 재투자 포함, 미국 자산은 원/달러 환율 변동을 포함한 원화 기준) |
| vol | 최근 3년 주간 수익률(원화 기준) 연환산 표준편차 |
| div | 최근 365일 지급 배당 합계 ÷ 현재가 (상장 1년 미만은 미표기) |
| divM | 같은 기간 배당락(분배)이 발생한 달의 비율(합 100) — 월 현금흐름용 |
| beta | 5년 월간 수익률 베타(국내 노출은 코스피, 그 외는 S&P500). 상장 3년 미만은 betaEst=true |
| bUS / bKR / bRate | 3년 주간 다중회귀: 수익률 = a + bUS×S&P500 + bKR×코스피 + bRate×Δ미국10년금리(%p). 스트레스 테스트에 사용 |
| per / pbr / psr | 최근 4개 분기 재무제표로 시가총액 기준 직접 계산. 재무제표 통화가 다르면(TSMC·ASML·알리바바) 최근 환율로 환산. 금융업 PSR은 기존 집계값 유지. 받지 못한 종목은 이전 값을 두고 `valAsOf`에 그 기준일을 남김 |
| fx / region / ac | 상품 구조 기준 분류(큐레이션): 환노출 0~1, 경제적 노출 지역, 자산군 |
| benchmarks | 코스피·S&P500 평균 PER·PBR·PSR·배당수익률은 외부 집계값이라 이 스크립트가 바꾸지 않고 기준일만 표기 |

국내 상장 해외 ETF는 한국 장 마감 시점에 전일 미국 종가를 반영하므로, 상관·베타 계산에서 하루 앞 거래일로 정렬해 시차 편향을 제거합니다.

## 한계

- 지수 추종 ETF(VOO·IVV·TIGER/KODEX/ACE 미국S&P500·TIGER 200·KODEX 200)의 PER 등은 해당 지수 평균 배수(외부 집계)를 그대로 씁니다. 다른 ETF는 밸류에이션이 없습니다.
- 과거 3년 통계는 위기 때의 상관 상승, 레버리지·옵션 상품의 비선형성을 반영하지 못합니다. 화면에는 "과거 데이터 기반 추정"이라고 표기합니다.
