#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
주식하는 개구리 계산기 — 포트폴리오 AI 진단용 종목·리스크 데이터 갱신 스크립트

실제 시장 데이터만 사용합니다 (가짜/랜덤/추정 데이터 생성 없음). 무료 라이브러리(yfinance)만 사용합니다.
  - 가격·배당·수익률·변동성·베타·상관계수: Yahoo Finance 일봉(yfinance)에서 직접 계산
  - PER·PBR·PSR: 최근 4개 분기 재무제표(yfinance)에서 시가총액 기준으로 직접 계산.
    재무제표를 받지 못한 종목은 이전 파일의 값을 그대로 두고 valAsOf(값의 기준일)를 이전 날짜로 남깁니다.
  - 시장 평균(코스피·S&P500)의 PER·PBR·PSR·배당수익률은 외부 집계값이라 이 스크립트가 바꾸지 않고 기준일만 표기합니다.

출력:
  data/portfolio-stocks.json  (종목별 지표 + 시장 평균 + 환율)
  data/portfolio-risk.json    (주간 수익률 상관계수 행렬 + 팩터 정보 → 포트폴리오 변동성·스트레스 테스트용)

실행:
  python3 -m venv .venv && .venv/bin/pip install yfinance pandas numpy
  .venv/bin/python scripts/update_portfolio_stocks.py [--out-dir data]
"""
import argparse
import json
import math
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd
import yfinance as yf

KST = timezone(timedelta(hours=9))
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# ---------------------------------------------------------------------------
# 추가 종목 (한국 투자자가 많이 보유하는 ETF·종목). 야후에서 깨끗하게 받아지는 것만 최종 파일에 남습니다.
# (sym, ticker, 표시 이름, 시장(상장), sector, theme, currency)
# ---------------------------------------------------------------------------
EXTRA = [
    # ---- 미국 상장 ETF ----
    ("VOO", "VOO", "VOO(S&P500)", "US", "ETF", "지수ETF", "USD"),
    ("IVV", "IVV", "IVV(S&P500)", "US", "ETF", "지수ETF", "USD"),
    ("VTI", "VTI", "VTI(미국전체)", "US", "ETF", "지수ETF", "USD"),
    ("QQQM", "QQQM", "QQQM(나스닥100)", "US", "ETF", "지수ETF", "USD"),
    ("SCHG", "SCHG", "SCHG(미국대형성장)", "US", "ETF", "성장ETF", "USD"),
    ("VYM", "VYM", "VYM(미국고배당)", "US", "ETF", "배당ETF", "USD"),
    ("VIG", "VIG", "VIG(미국배당성장)", "US", "ETF", "배당ETF", "USD"),
    ("JEPI", "JEPI", "JEPI(커버드콜 월배당)", "US", "ETF", "커버드콜ETF", "USD"),
    ("JEPQ", "JEPQ", "JEPQ(나스닥 커버드콜)", "US", "ETF", "커버드콜ETF", "USD"),
    ("SMH", "SMH", "SMH(반도체)", "US", "ETF", "반도체ETF", "USD"),
    ("TQQQ", "TQQQ", "TQQQ(나스닥 3배)", "US", "ETF", "레버리지ETF", "USD"),
    ("SOXL", "SOXL", "SOXL(반도체 3배)", "US", "ETF", "레버리지ETF", "USD"),
    ("SGOV", "SGOV", "SGOV(초단기 美국채)", "US", "CASH", "초단기채·현금성", "USD"),
    ("IEF", "IEF", "IEF(미국채7-10년)", "US", "BOND", "채권ETF", "USD"),
    ("BND", "BND", "BND(미국 종합채권)", "US", "BOND", "채권ETF", "USD"),
    ("GLD", "GLD", "GLD(금)", "US", "GOLD", "금", "USD"),
    ("DBC", "DBC", "DBC(원자재)", "US", "GOLD", "원자재", "USD"),
    ("VNQ", "VNQ", "VNQ(미국리츠)", "US", "RE", "리츠ETF", "USD"),
    ("O", "O", "리얼티인컴", "US", "RE", "리츠", "USD"),
    ("BRK-B", "BRK-B", "버크셔해서웨이B", "US", "FIN", "보험·지주", "USD"),
    # ---- 국내 상장 ETF ----
    ("102110", "102110.KS", "TIGER 200", "KR", "ETF", "지수ETF", "KRW"),
    ("360750", "360750.KS", "TIGER 미국S&P500", "KR", "ETF", "지수ETF", "KRW"),
    ("379800", "379800.KS", "KODEX 미국S&P500", "KR", "ETF", "지수ETF", "KRW"),
    ("360200", "360200.KS", "ACE 미국S&P500", "KR", "ETF", "지수ETF", "KRW"),
    ("133690", "133690.KS", "TIGER 미국나스닥100", "KR", "ETF", "지수ETF", "KRW"),
    ("379810", "379810.KS", "KODEX 미국나스닥100", "KR", "ETF", "지수ETF", "KRW"),
    ("381170", "381170.KS", "TIGER 미국테크TOP10", "KR", "ETF", "성장ETF", "KRW"),
    ("458730", "458730.KS", "TIGER 미국배당다우존스", "KR", "ETF", "배당ETF", "KRW"),
    ("489250", "489250.KS", "KODEX 미국배당다우존스", "KR", "ETF", "배당ETF", "KRW"),
    ("441640", "441640.KS", "KODEX 미국배당프리미엄액티브", "KR", "ETF", "커버드콜ETF", "KRW"),
    ("458760", "458760.KS", "TIGER 미국배당+7%프리미엄다우존스", "KR", "ETF", "커버드콜ETF", "KRW"),
    ("494300", "494300.KS", "KODEX 미국나스닥100데일리커버드콜OTM", "KR", "ETF", "커버드콜ETF", "KRW"),
    ("161510", "161510.KS", "PLUS 고배당주", "KR", "ETF", "배당ETF", "KRW"),
    ("091160", "091160.KS", "KODEX 반도체", "KR", "ETF", "반도체ETF", "KRW"),
    ("305720", "305720.KS", "KODEX 2차전지산업", "KR", "ETF", "2차전지ETF", "KRW"),
    ("122630", "122630.KS", "KODEX 레버리지", "KR", "ETF", "레버리지ETF", "KRW"),
    ("114800", "114800.KS", "KODEX 인버스", "KR", "ETF", "인버스ETF", "KRW"),
    ("305080", "305080.KS", "TIGER 미국채10년선물", "KR", "BOND", "채권ETF", "KRW"),
    ("453850", "453850.KS", "ACE 미국30년국채액티브(H)", "KR", "BOND", "채권ETF", "KRW"),
    ("304660", "304660.KS", "KODEX 미국채울트라30년선물(H)", "KR", "BOND", "채권ETF", "KRW"),
    ("148070", "148070.KS", "KIWOOM 국고채10년", "KR", "BOND", "채권ETF", "KRW"),
    ("329750", "329750.KS", "TIGER 미국달러단기채권액티브", "KR", "CASH", "초단기채·현금성", "KRW"),
    ("357870", "357870.KS", "TIGER CD금리투자KIS(합성)", "KR", "CASH", "초단기채·현금성", "KRW"),
    ("459580", "459580.KS", "KODEX CD금리액티브(합성)", "KR", "CASH", "초단기채·현금성", "KRW"),
    ("411060", "411060.KS", "ACE KRX금현물", "KR", "GOLD", "금", "KRW"),
    ("132030", "132030.KS", "KODEX 골드선물(H)", "KR", "GOLD", "금", "KRW"),
]

# 큐레이션 메타(시장 데이터가 아니라 상품 구조 분류): 경제적 노출 지역 · 환노출(0=환헤지/원화자산, 1=달러 노출)
REGION_OVERRIDE = {
    # 국내 상장 해외(미국) 지수·배당·채권 ETF — 가격은 원화지만 기초자산은 미국
    "360750": "US", "379800": "US", "360200": "US", "133690": "US", "379810": "US", "381170": "US",
    "458730": "US", "489250": "US", "441640": "US", "458760": "US", "494300": "US",
    "305080": "US", "453850": "US", "304660": "US", "329750": "US",
    # 금·원자재는 지역 구분 없음
    "GLD": "ETC", "DBC": "ETC", "411060": "ETC", "132030": "ETC",
}
FX_OVERRIDE = {
    "453850": 0.0, "304660": 0.0, "132030": 0.0,   # (H) 환헤지
    "357870": 0.0, "459580": 0.0, "148070": 0.0, "161510": 0.0, "091160": 0.0, "305720": 0.0,
    "122630": 0.0, "114800": 0.0, "102110": 0.0, "069500": 0.0,
}
# 지수를 그대로 추종하는 ETF는 해당 지수의 시장 평균 배수(benchmarks, 외부 집계)를 그대로 적용 — 기존 KODEX 200·SPY와 같은 방식
INDEX_MULT = {"VOO": "US", "IVV": "US", "360750": "US", "379800": "US", "360200": "US", "102110": "KR"}

# 야후 심볼이 사라졌거나 값이 이상할 때 제외하고 싶은 항목은 여기에
EXCLUDE = set()

INDEX_TICKERS = {"SP": "^GSPC", "KS": "^KS11", "TNX": "^TNX", "FX": "USDKRW=X"}


def ac_of(sector):
    return {"ETF": "etf", "BOND": "bond", "CASH": "cash", "GOLD": "gold", "RE": "reit"}.get(sector, "stock")


def fnum(v, nd=2):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(v):
        return None
    return round(v, nd)


# ---------------------------------------------------------------------------
# 데이터 수집
# ---------------------------------------------------------------------------
def download_all(tickers, period="5y", chunk=40, tries=3):
    """일봉(원본 종가·수정종가·배당)을 티커별 DataFrame으로 반환."""
    out = {}
    for i in range(0, len(tickers), chunk):
        part = tickers[i:i + chunk]
        for attempt in range(tries):
            try:
                df = yf.download(part, period=period, interval="1d", auto_adjust=False, actions=True,
                                 group_by="ticker", threads=True, progress=False)
                break
            except Exception as e:  # noqa
                print("download retry", attempt, e, file=sys.stderr)
                time.sleep(3)
                df = None
        if df is None:
            continue
        for t in part:
            try:
                sub = df[t] if len(part) > 1 else df
                sub = sub.dropna(subset=["Close"])
                if len(sub):
                    out[t] = sub
            except KeyError:
                pass
    return out


def tz_naive(s):
    s = s.copy()
    s.index = pd.to_datetime(s.index).tz_localize(None).normalize()
    return s


def fundamentals(ticker, price_ccy, sector=""):
    if sector in ("ETF", "BOND", "CASH", "GOLD"):
        return {"cap": None, "per": None, "pbr": None, "psr": None, "ok": False}
    for attempt in range(4):
        r = _fundamentals(ticker, price_ccy)
        if r.get("err") != "rate":
            return r
        time.sleep(8 * (attempt + 1))
    return r


def _fundamentals(ticker, price_ccy):
    """시가총액·PER·PBR·PSR을 분기 재무제표에서 직접 계산. 실패하면 None 필드."""
    res = {"cap": None, "per": None, "pbr": None, "psr": None, "ok": False}
    try:
        t = yf.Ticker(ticker)
        info = t.info or {}
        cap = info.get("marketCap")
        res["cap"] = float(cap) if cap else None
        fin_ccy = info.get("financialCurrency")
        conv = 1.0
        if fin_ccy and fin_ccy != price_ccy:
            # 재무제표 통화가 주가 통화와 다르면(예: TSMC·ASML·알리바바) 최근 환율로 환산
            try:
                hh = yf.Ticker("%s%s=X" % (fin_ccy, price_ccy)).history(period="10d")["Close"].dropna()
                conv = float(hh.iloc[-1])
            except Exception:  # noqa
                return res
        if not cap:
            return res
        inc = t.quarterly_income_stmt
        bs = t.quarterly_balance_sheet
        if inc is not None and len(inc.columns):
            for row in ("Net Income Common Stockholders", "Net Income"):
                if row in inc.index:
                    q = inc.loc[row].dropna().sort_index(ascending=False)
                    if len(q) >= 4:
                        ni = float(q.iloc[:4].sum()) * conv
                        res["per"] = fnum(cap / ni) if ni > 0 else None
                        res["ok"] = True
                    break
            for row in ("Total Revenue", "Operating Revenue"):
                if row in inc.index:
                    q = inc.loc[row].dropna().sort_index(ascending=False)
                    if len(q) >= 4:
                        rev = float(q.iloc[:4].sum()) * conv
                        res["psr"] = fnum(cap / rev) if rev > 0 else None
                        res["ok"] = True
                    break
        if bs is not None and len(bs.columns):
            for row in ("Common Stock Equity", "Stockholders Equity", "Total Equity Gross Minority Interest"):
                if row in bs.index:
                    q = bs.loc[row].dropna().sort_index(ascending=False)
                    if len(q):
                        eq = float(q.iloc[0]) * conv
                        res["pbr"] = fnum(cap / eq) if eq > 0 else None
                        res["ok"] = True
                    break
    except Exception as e:  # noqa
        if "Too Many Requests" in str(e) or "Rate limit" in str(e):
            res["err"] = "rate"
        else:
            print("fund fail", ticker, str(e)[:80], file=sys.stderr)
    return res


def load_cache(cache_dir, name, max_age_h=12):
    import pickle
    if not cache_dir:
        return None
    p = os.path.join(cache_dir, name + ".pkl")
    if os.path.exists(p) and time.time() - os.path.getmtime(p) < max_age_h * 3600:
        return pickle.load(open(p, "rb"))
    return None


def save_cache(cache_dir, name, obj):
    import pickle
    if cache_dir:
        os.makedirs(cache_dir, exist_ok=True)
        pickle.dump(obj, open(os.path.join(cache_dir, name + ".pkl"), "wb"))


def weekly(series):
    s = series.dropna()
    return s.resample("W-FRI").last().dropna()


def beta_monthly(asset, index, min_months=18):
    a = asset.resample("ME").last().pct_change()
    b = index.resample("ME").last().pct_change()
    df = pd.concat([a, b], axis=1, join="inner").dropna().iloc[-60:]
    if len(df) < min_months:
        return None, len(df)
    x, y = df.iloc[:, 1].values, df.iloc[:, 0].values
    v = np.var(x, ddof=1)
    return (float(np.cov(x, y, ddof=1)[0, 1] / v) if v > 0 else None), len(df)


def nearest_psd(c):
    c = (c + c.T) / 2
    w, v = np.linalg.eigh(c)
    w = np.clip(w, 1e-6, None)
    c2 = (v * w) @ v.T
    d = np.sqrt(np.diag(c2))
    c2 = c2 / np.outer(d, d)
    np.fill_diagonal(c2, 1.0)
    return c2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", default=os.path.join(ROOT, "data"))
    ap.add_argument("--workers", type=int, default=3)
    ap.add_argument("--cache", default=None, help="다운로드 결과 임시 캐시 폴더(반복 실행 시 야후 요청 제한 회피)")
    args = ap.parse_args()

    stocks_path = os.path.join(args.out_dir, "portfolio-stocks.json")
    old = json.load(open(stocks_path, encoding="utf-8"))
    old_by = {s["sym"]: s for s in old["stocks"]}

    universe = []
    for s in old["stocks"]:
        if s["sym"] in EXCLUDE:
            continue
        universe.append({k: s[k] for k in ("sym", "ticker", "name", "market", "sector", "theme", "currency")})
    have = {u["sym"] for u in universe}
    for sym, tk, name, mk, sec, theme, ccy in EXTRA:
        if sym not in have and sym not in EXCLUDE:
            universe.append(dict(sym=sym, ticker=tk, name=name, market=mk, sector=sec, theme=theme, currency=ccy))
    print("universe", len(universe), flush=True)

    tickers = [u["ticker"] for u in universe]
    want = tickers + list(INDEX_TICKERS.values())
    hist = load_cache(args.cache, "hist")
    if hist is None:
        hist = download_all(want)
        for rnd in range(5):  # 야후 요청 제한으로 빠진 티커는 간격을 두고 다시 받음
            missing = [t for t in want if t not in hist]
            if not missing:
                break
            print("재시도", rnd + 1, "누락", len(missing), flush=True)
            time.sleep(40)
            hist.update(download_all(missing, chunk=10))
        save_cache(args.cache, "hist", hist)
    idx = {k: tz_naive(hist[v]["Adj Close"] if k != "FX" else hist[v]["Close"]) for k, v in INDEX_TICKERS.items() if v in hist}
    for need in ("SP", "KS", "TNX", "FX"):
        if need not in idx:
            sys.exit("지수 데이터 수집 실패: " + need)
    tnx = idx["TNX"]
    if tnx.median() > 20:  # 과거엔 수익률×10 형태로 제공
        tnx = tnx / 10
    fx_daily = idx["FX"].dropna()
    cutoff = max(tz_naive(hist[t]["Close"]).dropna().index[-1] for t in tickers if t in hist)
    fx_daily = fx_daily[fx_daily.index <= cutoff]
    fx_last = float(fx_daily.iloc[-1])
    fx_date = fx_daily.index[-1].strftime("%Y-%m-%d")

    # 펀더멘털 병렬 수집
    print("fundamentals ...", flush=True)
    funds = load_cache(args.cache, "funds")
    if funds is None:
        with ThreadPoolExecutor(max_workers=args.workers) as ex:
            funds = list(ex.map(lambda u: fundamentals(u["ticker"], u["currency"], u["sector"]), universe))
        save_cache(args.cache, "funds", funds)

    wk_krw = {}      # 원화 기준 주간 수익률(상관계수·변동성용)
    rows = []
    dropped = []
    for u, fd in zip(universe, funds):
        t = u["ticker"]
        if t not in hist:
            dropped.append((u["sym"], "no history"))
            continue
        h = hist[t]
        close = tz_naive(h["Close"]).dropna()
        adj = tz_naive(h["Adj Close"]).dropna()
        if len(close) < 150:
            dropped.append((u["sym"], "short history %d" % len(close)))
            continue
        sym = u["sym"]
        o = old_by.get(sym, {})
        region = REGION_OVERRIDE.get(sym, u["market"])
        fxe = FX_OVERRIDE.get(sym, 1.0 if (u["currency"] == "USD" or sym in REGION_OVERRIDE and region == "US") else 0.0)
        if sym in ("GLD", "DBC", "411060"):
            fxe = 1.0
        last_date = close.index[-1]
        price = float(close.iloc[-1])

        # 1년 후행 배당수익률 (최근 365일 지급 배당 합 ÷ 현재가)
        divs = h["Dividends"].dropna() if "Dividends" in h else pd.Series(dtype=float)
        divs = tz_naive(divs[divs > 0]) if len(divs) else divs
        first_date = close.index[0]
        if (last_date - first_date).days < 370:
            div = None
        else:
            d12 = float(divs[divs.index > last_date - pd.Timedelta(days=365)].sum()) if len(divs) else 0.0
            div = fnum(d12 / price * 100)

        # 국내 상장 해외자산 ETF는 한국 장 마감 시점에 전일 미국 종가를 반영하므로 하루 앞 거래일로 정렬(주간 수익률의 시차 편향 제거)
        if u["market"] == "KR" and region == "US":
            adj = adj.copy()
            adj.index = adj.index - pd.tseries.offsets.BDay(1)
            adj = adj[~adj.index.duplicated(keep="last")]
        # 배당락일 기준 월별 배당 분포(최근 365일 실제 지급 이력, 합계 100) — 월 현금흐름 시뮬레이션용
        div_m = None
        if div and len(divs):
            rec = divs[divs.index > last_date - pd.Timedelta(days=365)]
            tot = float(rec.sum())
            if tot > 0:
                m = [0.0] * 12
                for d, v in rec.items():
                    m[d.month - 1] += float(v) / tot * 100
                div_m = [int(round(x)) for x in m]
                diff = 100 - sum(div_m)
                div_m[div_m.index(max(div_m))] += diff
        # 원화 기준 수정종가(환율 포함) — 일봉
        fxa = fx_daily.reindex(adj.index, method="ffill")
        if u["currency"] == "USD":
            krw = adj * (fxa ** fxe if fxe else 1.0)
            usd_base = adj
        else:
            krw = adj
            usd_base = adj / fxa if fxe else adj
        krw = krw.dropna()
        ref = krw.index[-1] - pd.Timedelta(days=365)
        past = krw[krw.index <= ref]
        ret1y = fnum((krw.iloc[-1] / past.iloc[-1] - 1) * 100) if len(past) else None
        w_krw = weekly(krw).pct_change().dropna().iloc[-156:]
        vol = fnum(w_krw.std(ddof=1) * math.sqrt(52) * 100) if len(w_krw) >= 40 else None
        wk_krw[sym] = w_krw

        # 팩터 부하(주간 3년, 현지 통화 기준): 수익률 = a + bUS·S&P500 + bKR·코스피 + bRate·Δ미국10년금리(%p)
        wb = weekly(usd_base).pct_change()
        f = pd.concat([wb, weekly(idx["SP"]).pct_change(), weekly(idx["KS"]).pct_change(), weekly(tnx).diff()], axis=1, join="inner").dropna().iloc[-156:]
        bUS = bKR = bRate = None
        if len(f) >= 60:
            X = np.column_stack([np.ones(len(f)), f.iloc[:, 1].values, f.iloc[:, 2].values, f.iloc[:, 3].values])
            coef, *_ = np.linalg.lstsq(X, f.iloc[:, 0].values, rcond=None)
            bUS, bKR, bRate = fnum(coef[1], 3), fnum(coef[2], 3), fnum(coef[3] * 100, 2)  # bRate: 금리 +1%p당 수익률(%)

        # 지수 대비 베타(5년 월간, 국내 노출은 코스피·그 외는 S&P500 기준)
        home = idx["KS"] if region == "KR" else idx["SP"]
        base_for_beta = usd_base if (fxe and u["currency"] == "KRW") else adj
        bt, nm = beta_monthly(base_for_beta, home)
        beta_est = nm < 36
        fresh_val = fd["ok"] and u["sector"] not in ("ETF", "BOND", "CASH", "GOLD")
        is_idx_product = u["sector"] in ("ETF", "BOND", "CASH", "GOLD")
        new_psr = fd["psr"]
        if fresh_val and u["sector"] == "FIN" and o.get("psr") is not None:
            new_psr = o.get("psr")  # 금융사 '매출' 정의가 달라 기존 집계 방식(시장 평균과 같은 기준) 유지
        row = dict(
            sym=sym, ticker=t, name=u["name"], market=u["market"], sector=u["sector"], theme=u["theme"],
            currency=u["currency"], region=region, ac=ac_of(u["sector"]), fx=fxe,
            price=fnum(price, 2 if u["currency"] == "USD" else 0), priceDate=last_date.strftime("%Y-%m-%d"),
            per=fd["per"] if fresh_val else o.get("per"),
            pbr=fd["pbr"] if fresh_val else o.get("pbr"),
            psr=new_psr if fresh_val else o.get("psr"),
            div=div if div is not None else o.get("div"),
            beta=fnum(bt) if bt is not None else o.get("beta"),
            betaEst=bool(beta_est) if bt is not None else True,
            cap=fd["cap"] if fd["cap"] else o.get("cap"),
            divM=div_m, ret1y=ret1y, vol=vol, bUS=bUS, bKR=bKR, bRate=bRate,
            note=o.get("note"),
            valAsOf=(last_date.strftime("%Y-%m-%d") if fresh_val else (o.get("valAsOf") or (old.get("asOf") if o.get("valSrc") or "valSrc" not in o and o.get("per") is not None or o.get("pbr") is not None else None))),
            valSrc=("재무제표 직접 계산" if fresh_val else (o.get("valSrc") or ("지수 배수(외부 집계)" if (o and is_idx_product and (o.get("per") or o.get("pbr"))) else ("이전 갱신값 유지" if (o and (o.get("per") or o.get("pbr") or o.get("psr"))) else None)))),
        )
        if sym in INDEX_MULT:
            b = old["benchmarks"][INDEX_MULT[sym]]
            row["per"], row["pbr"], row["psr"] = b.get("per"), b.get("pbr"), b.get("psr")
            row["valAsOf"], row["valSrc"] = b.get("asOf", "2026-11-25"), ("S&P500 지수 배수(외부 집계)" if INDEX_MULT[sym] == "US" else "코스피 지수 배수(외부 집계)")
            row["note"] = "지수 추종 ETF — 해당 지수의 시장 평균 배수 적용"
        elif u["sector"] in ("ETF", "BOND", "CASH", "GOLD") and not o:
            row["note"] = "ETF 상품 — 구성 종목 밸류에이션 미수록"
            if u["theme"] == "커버드콜ETF":
                row["note"] = "커버드콜 — 분배금에 옵션 프리미엄·원금 환급 성격이 섞여 있어 분배율이 총수익과 다를 수 있음"
            elif u["theme"] == "레버리지ETF":
                row["note"] = "레버리지 — 일일 수익률의 배수를 추종, 장기 보유 시 기초지수와 괴리 발생"
        rows.append(row)

    lost = [sym for sym, _ in dropped if sym in old_by]
    if lost:
        sys.exit("기존 종목 %d개의 데이터를 받지 못해 파일을 갱신하지 않았습니다: %s" % (len(lost), lost))

    # 상관계수 행렬 (원화 기준 주간 수익률, 3년)
    syms = [r["sym"] for r in rows]
    R = pd.concat([wk_krw[s].rename(s) for s in syms], axis=1, sort=True)
    C = R.corr(min_periods=40).reindex(index=syms, columns=syms)
    C = np.array(C.fillna(0.3).values, dtype=float)
    np.fill_diagonal(C, 1.0)
    C = nearest_psd(C)
    corr_rows = [[int(round(C[i, j] * 100)) for j in range(i + 1, len(syms))] for i in range(len(syms))]

    # 팩터 간 동조성: 한쪽이 -1% 일 때 다른 쪽의 평균 움직임
    fa = pd.concat([weekly(idx["SP"]).pct_change(), weekly(idx["KS"]).pct_change()], axis=1, join="inner").dropna().iloc[-156:]
    sp, ks = fa.iloc[:, 0].values, fa.iloc[:, 1].values
    g_ks_on_sp = float(np.cov(sp, ks, ddof=1)[0, 1] / np.var(sp, ddof=1))
    h_sp_on_ks = float(np.cov(sp, ks, ddof=1)[0, 1] / np.var(ks, ddof=1))

    fxw = weekly(idx["FX"]).pct_change()
    fb = pd.concat([fxw, weekly(idx["SP"]).pct_change()], axis=1, join="inner").dropna().iloc[-156:]
    g_fx_on_sp = float(np.cov(fb.iloc[:, 0], fb.iloc[:, 1], ddof=1)[0, 1] / np.var(fb.iloc[:, 1], ddof=1))

    def idx_vol(s):
        w = weekly(s).pct_change().dropna().iloc[-156:]
        return fnum(w.std(ddof=1) * math.sqrt(52) * 100)

    def idx_ret1y(s):
        s = s.dropna()
        past = s[s.index <= s.index[-1] - pd.Timedelta(days=365)]
        return fnum((s.iloc[-1] / past.iloc[-1] - 1) * 100)

    as_of = max(r["priceDate"] for r in rows)
    kr_dates = [r["priceDate"] for r in rows if r["market"] == "KR"]
    us_dates = [r["priceDate"] for r in rows if r["market"] == "US"]

    # 자산군별 기본값(직접 입력 종목용) — 실제 수록 종목의 중앙값
    def med(sel, key):
        vals = [r[key] for r in rows if sel(r) and r.get(key) is not None]
        return fnum(float(np.median(vals)), 3) if vals else None

    class_defaults = {}
    for ac in ("stock", "etf", "bond", "cash", "gold", "reit"):
        sel = (lambda r, ac=ac: r["ac"] == ac)
        class_defaults[ac] = {k: med(sel, k) for k in ("vol", "bUS", "bKR", "bRate", "div", "ret1y")}
        class_defaults[ac]["n"] = sum(1 for r in rows if sel(r))

    rows.sort(key=lambda r: (0 if r["market"] == "KR" else 1, r["sym"]))
    # 기존 순서 유지: 기존 종목은 원래 순서, 신규는 뒤에
    order = {s["sym"]: i for i, s in enumerate(old["stocks"])}
    rows.sort(key=lambda r: (order.get(r["sym"], 10**6), r["sym"]))

    out = dict(old)
    out["asOf"] = as_of
    out["asOfKR"] = max(kr_dates) if kr_dates else None
    out["asOfUS"] = max(us_dates) if us_dates else None
    out["generatedBy"] = "주식하는 개구리 계산기 · scripts/update_portfolio_stocks.py (yfinance, 무료)"
    out["generatedAt"] = datetime.now(KST).strftime("%Y-%m-%d %H:%M KST")
    out["fx"] = {"USDKRW": fnum(fx_last), "asOf": fx_date}
    out["benchmarks"] = old["benchmarks"]
    for k, v in out["benchmarks"].items():
        v.setdefault("asOf", "2026-11-25")
        v.setdefault("note", "외부 집계값 — 이 스크립트가 갱신하지 않고 기준일만 표기")
    out["market"] = {
        "SP500": {"ret1y": idx_ret1y(idx["SP"]), "vol": idx_vol(idx["SP"]), "asOf": idx["SP"].index[-1].strftime("%Y-%m-%d")},
        "KOSPI": {"ret1y": idx_ret1y(idx["KS"]), "vol": idx_vol(idx["KS"]), "asOf": idx["KS"].index[-1].strftime("%Y-%m-%d")},
        "USDKRW": {"ret1y": idx_ret1y(idx["FX"]), "vol": idx_vol(idx["FX"]), "asOf": fx_date},
        "US10Y": {"level": fnum(float(tnx.dropna().iloc[-1])), "asOf": tnx.dropna().index[-1].strftime("%Y-%m-%d")},
    }
    out["method"] = dict(old["method"])
    out["method"].update({
        "price": "야후 파이낸스 일봉 최종 거래일 종가(원본, 배당 미조정)",
        "ret1y": "최근 1년 총수익률(배당 재투자 포함, 미국 자산은 원/달러 환율 변동 포함한 원화 기준)",
        "vol": "최근 3년 주간 수익률(원화 기준)의 연환산 표준편차",
        "div": "최근 365일 지급 배당 합계 ÷ 현재가 (상장 1년 미만은 이전 값/미표기)",
        "beta": "최근 5년 월간 수익률 기준 베타(국내 노출은 코스피, 그 외는 S&P500 대비). 상장 3년 미만은 betaEst=true",
        "bUS/bKR/bRate": "최근 3년 주간 다중회귀 부하: 수익률 = a + bUS×S&P500 + bKR×코스피 + bRate×Δ미국10년금리(%p). bRate는 금리 +1%p당 수익률(%)",
        "fx": "원/달러 환노출 비율(0=원화자산·환헤지, 1=달러 노출) — 상품 구조 기준 분류",
        "region": "경제적 노출 지역(KR/US/ETC) — 국내 상장 해외 ETF는 기초자산 기준",
    })
    out["factors"] = {"gKRonUS": fnum(g_ks_on_sp, 3), "hUSonKR": fnum(h_sp_on_ks, 3), "gFXonUS": fnum(g_fx_on_sp, 3),
                      "note": "한쪽 지수가 -1% 움직일 때 다른 쪽 지수의 평균적 동반 변동(최근 3년 주간)"}
    out.pop("classDefaults", None)
    out["stocks"] = rows

    risk = {"asOf": as_of, "window": "최근 3년 주간 수익률(원화 기준)", "syms": syms,
            "corrUpper": corr_rows, "note": "대각선 제외 상삼각 상관계수 ×100 (정수)"}
    json.dump(out, open(stocks_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(risk, open(os.path.join(args.out_dir, "portfolio-risk.json"), "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))
    print("종목 %d개 · 기준일 %s (KR %s / US %s) · 제외: %s" % (len(rows), as_of, out["asOfKR"], out["asOfUS"], dropped), flush=True)


if __name__ == "__main__":
    main()
