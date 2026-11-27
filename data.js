// Artificial Analysis Intelligence Index v5.0.2 Benchmark Dataset
// Reference Timestamp: 2026-11-27 00:25 PST (2026-11-27 17:25 KST)
// Source: https://artificialanalysis.ai/leaderboards/models

window.AI_BENCHMARK_META = {
  indexVersion: "AA Intelligence Index v5.0.2",
  referenceDatePST: "2026-11-27 00:25 PST",
  referenceDateKST: "2026-11-27 17:25 KST",
  medianIntelligence: 44,
  medianTimeMin: 12.2,
  medianTokensM: 65.4,
  aaLinks: {
    home: "https://artificialanalysis.ai/",
    leaderboard: "https://artificialanalysis.ai/leaderboards/models",
    google: "https://artificialanalysis.ai/models/creators/google",
    methodology: "https://artificialanalysis.ai/methodology/intelligence-benchmarking"
  }
};

// group: "core" (Gemini 4 Hydrogen/Neon/Carbon), "frontier" (AA >= 54 competitors), "corner" (Argon & 3.8 Flash)
window.AI_MODELS = [
  {
    id: "gemini-4-neon",
    name: "Gemini 4 Neon",
    koName: "Gemini 4 네온",
    shortName: "4 네온",
    lab: "Google",
    group: "core",
    accent: "#0A7AFF",
    symbol: "Ne",
    atomicNo: "10",
    releaseDate: "2026.11.18",
    context: "1M",
    inputPrice: 3.0,
    outputPrice: 15.0,
    defaultEffort: "high",
    aaUrl: "https://artificialanalysis.ai/models/gemini-4-neon",
    tagline: "최고의 올라운더 · Carbon 동급 지능에 2.7배 빠른 실전 주력",
    bestFor: ["복잡한 코딩", "고빈도 분석", "밸런스 주력"],
    efforts: {
      low: {
        aa: 44,
        timeMin: 3.8,
        costUsd: 0.88,
        speedTps: 96,
        ttftSec: 19.06,
        tokensM: 44,
        tokensEst: true
      },
      medium: {
        aa: 55,
        timeMin: 8.8,
        costUsd: 1.9,
        speedTps: 95,
        ttftSec: 27.5,
        tokensM: 101,
        tokensEst: true
      },
      high: {
        aa: 60,
        timeMin: 14.7,
        costUsd: 3.74,
        speedTps: 102,
        ttftSec: 36.72,
        tokensM: 180,
        tokensEst: true
      },
      xhigh: {
        aa: 62,
        timeMin: 27.7,
        costUsd: 6.44,
        speedTps: 85,
        ttftSec: 61.65,
        tokensM: 283,
        tokensEst: false
      }
    }
  },
  {
    id: "gemini-4-carbon",
    name: "Gemini 4 Carbon",
    koName: "Gemini 4 탄소",
    shortName: "4 탄소",
    lab: "Google",
    group: "core",
    accent: "#166E5C",
    symbol: "C",
    atomicNo: "06",
    releaseDate: "2026.10.28",
    context: "1M",
    inputPrice: 4.0,
    outputPrice: 20.0,
    defaultEffort: "high",
    aaUrl: "https://artificialanalysis.ai/models/gemini-4-carbon",
    tagline: "깊은 장기 추론 · 물리/과학·보안·터미널 난제 해결 특화",
    bestFor: ["장기 추론", "과학·물리", "터미널 에이전트"],
    efforts: {
      low: {
        aa: 54,
        timeMin: 29.0,
        costUsd: 7.19,
        speedTps: 50,
        ttftSec: 12.74,
        tokensM: 146,
        tokensEst: true
      },
      medium: {
        aa: 58,
        timeMin: 29.1,
        costUsd: 6.59,
        speedTps: 59,
        ttftSec: 41.94,
        tokensM: 173,
        tokensEst: true
      },
      high: {
        aa: 60,
        timeMin: 39.8,
        costUsd: 7.76,
        speedTps: 51,
        ttftSec: 79.3,
        tokensM: 205,
        tokensEst: false
      }
    }
  },
  {
    id: "gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen",
    koName: "Gemini 4 수소",
    shortName: "4 수소",
    lab: "Google",
    group: "core",
    accent: "#DF572A",
    symbol: "H",
    atomicNo: "01",
    releaseDate: "2026.11.12",
    context: "1M",
    inputPrice: 1.5,
    outputPrice: 7.5,
    defaultEffort: "high",
    aaUrl: "https://artificialanalysis.ai/models/gemini-4-hydrogen",
    tagline: "초고속 178 tok/s · 일상 코딩과 대량 에이전트 워크플로우 기준점",
    bestFor: ["빠른 반복 작업", "대량 처리", "실시간 코딩"],
    efforts: {
      low: {
        aa: 27,
        timeMin: 1.6,
        costUsd: 0.37,
        speedTps: 151,
        ttftSec: 5.96,
        tokensM: 29,
        tokensEst: true
      },
      medium: {
        aa: 41,
        timeMin: 3.9,
        costUsd: 0.8,
        speedTps: 168,
        ttftSec: 12.56,
        tokensM: 78,
        tokensEst: true
      },
      high: {
        aa: 51,
        timeMin: 8.0,
        costUsd: 1.87,
        speedTps: 177,
        ttftSec: 17.36,
        tokensM: 168,
        tokensEst: true
      },
      xhigh: {
        aa: 54,
        timeMin: 14.4,
        costUsd: 3.16,
        speedTps: 178,
        ttftSec: 50.7,
        tokensM: 304,
        tokensEst: false
      }
    }
  },

  // --- Frontier models >= Gemini 4 Hydrogen (AA 54+) ---
  {
    id: "claude-fable-5-2",
    name: "Claude Fable 5.2",
    koName: "Claude Fable 5.2",
    shortName: "Fable 5.2",
    lab: "Anthropic",
    group: "frontier",
    accent: "#B84C2B",
    releaseDate: "2026.11.09",
    context: "1M",
    inputPrice: 8.0,
    outputPrice: 40.0,
    defaultEffort: "max",
    aaUrl: "https://artificialanalysis.ai/models/claude-fable-5-2",
    tagline: "현시점 AA 지능 전체 1위(65) · 비용보다 압도적 정확도가 최우선일 때",
    bestFor: ["최고 난이도 연구", "엔지니어링 1위", "지식 정확도"],
    efforts: {
      low: {
        aa: 54,
        timeMin: 5.3,
        costUsd: 3.1,
        speedTps: 112,
        ttftSec: 8.56,
        tokensM: 36,
        tokensEst: true
      },
      medium: {
        aa: 56,
        timeMin: 6.5,
        costUsd: 3.8,
        speedTps: 110,
        ttftSec: 11.4,
        tokensM: 43,
        tokensEst: true
      },
      high: {
        aa: 62,
        timeMin: 14.5,
        costUsd: 9.08,
        speedTps: 113,
        ttftSec: 26.82,
        tokensM: 99,
        tokensEst: true
      },
      xhigh: {
        aa: 62,
        timeMin: 23.8,
        costUsd: 14.83,
        speedTps: 113,
        ttftSec: 74.04,
        tokensM: 163,
        tokensEst: true
      },
      max: {
        aa: 65,
        timeMin: 40.3,
        costUsd: 26.54,
        speedTps: 113,
        ttftSec: 240.19,
        tokensM: 275,
        tokensEst: false
      }
    }
  },
  {
    id: "gpt-6-2-astra",
    name: "GPT-6.2 Astra",
    koName: "GPT-6.2 Astra",
    shortName: "6.2 Astra",
    lab: "OpenAI",
    group: "frontier",
    accent: "#1D242B",
    releaseDate: "2026.11.17",
    context: "1M",
    inputPrice: 8.0,
    outputPrice: 40.0,
    defaultEffort: "medium",
    aaUrl: "https://artificialanalysis.ai/models/gpt-6-2-astra",
    tagline: "극강의 토큰 절약형 프론티어 · 65.8M 토큰만으로 62점 달성",
    bestFor: ["초고효율 고지능", "과학·터미널", "빠른 작업 완료"],
    efforts: {
      low: {
        aa: 46,
        timeMin: 2.2,
        costUsd: 0.66,
        speedTps: 40,
        ttftSec: 3.08,
        tokensM: 8.4,
        tokensEst: true
      },
      medium: {
        aa: 57,
        timeMin: 5.1,
        costUsd: 1.62,
        speedTps: 43,
        ttftSec: 3.45,
        tokensM: 21,
        tokensEst: true
      },
      high: {
        aa: 60,
        timeMin: 6.8,
        costUsd: 2.07,
        speedTps: 44,
        ttftSec: 26.34,
        tokensM: 29,
        tokensEst: true
      },
      xhigh: {
        aa: 62,
        timeMin: 8.8,
        costUsd: 2.52,
        speedTps: 42,
        ttftSec: 56.27,
        tokensM: 35,
        tokensEst: true
      },
      max: {
        aa: 62,
        timeMin: 16.1,
        costUsd: 4.0,
        speedTps: 43,
        ttftSec: 170.61,
        tokensM: 65.8,
        tokensEst: false
      }
    }
  },
  {
    id: "claude-opus-5-5",
    name: "Claude Opus 5.5",
    koName: "Claude Opus 5.5",
    shortName: "Opus 5.5",
    lab: "Anthropic",
    group: "frontier",
    accent: "#9E4627",
    releaseDate: "2026.09.22",
    context: "1M",
    inputPrice: 4.0,
    outputPrice: 20.0,
    defaultEffort: "max",
    aaUrl: "https://artificialanalysis.ai/models/claude-opus-5-5",
    tagline: "코딩 에이전트·지식 업무 강자 · AA-Briefcase 최상위권",
    bestFor: ["코딩 에이전트", "문서·지식 업무", "복합 리팩토링"],
    efforts: {
      low: {
        aa: 35,
        timeMin: 2.9,
        costUsd: 0.98,
        speedTps: 110,
        ttftSec: 5.54,
        tokensM: 24,
        tokensEst: true
      },
      medium: {
        aa: 48,
        timeMin: 6.7,
        costUsd: 2.45,
        speedTps: 109,
        ttftSec: 13.76,
        tokensM: 55,
        tokensEst: true
      },
      high: {
        aa: 52,
        timeMin: 9.0,
        costUsd: 3.46,
        speedTps: 112,
        ttftSec: 21.79,
        tokensM: 76,
        tokensEst: true
      },
      xhigh: {
        aa: 58,
        timeMin: 15.4,
        costUsd: 6.05,
        speedTps: 112,
        ttftSec: 83.49,
        tokensM: 131,
        tokensEst: true
      },
      max: {
        aa: 59,
        timeMin: 24.6,
        costUsd: 10.04,
        speedTps: 118,
        ttftSec: 340.35,
        tokensM: 218,
        tokensEst: false
      }
    }
  },
  {
    id: "gpt-6-2-sol",
    name: "GPT-6.2 Sol",
    koName: "GPT-6.2 Sol",
    shortName: "6.2 Sol",
    lab: "OpenAI",
    group: "frontier",
    accent: "#3B4A58",
    releaseDate: "2026.11.17",
    context: "1M",
    inputPrice: 2.0,
    outputPrice: 10.0,
    defaultEffort: "max",
    aaUrl: "https://artificialanalysis.ai/models/gpt-6-2-sol",
    tagline: "가성비 괴물 · 단 $1.01/태스크, 11.2분으로 57점 달성",
    bestFor: ["최고 가성비", "저토큰 실무", "API 대량 호출"],
    efforts: {
      low: {
        aa: 41,
        timeMin: 1.8,
        costUsd: 0.18,
        speedTps: 55,
        ttftSec: 2.04,
        tokensM: 9.0,
        tokensEst: true
      },
      medium: {
        aa: 52,
        timeMin: 3.9,
        costUsd: 0.41,
        speedTps: 58,
        ttftSec: 4.14,
        tokensM: 20.5,
        tokensEst: true
      },
      high: {
        aa: 55,
        timeMin: 5.9,
        costUsd: 0.56,
        speedTps: 57,
        ttftSec: 19.57,
        tokensM: 30.5,
        tokensEst: true
      },
      xhigh: {
        aa: 56,
        timeMin: 7.0,
        costUsd: 0.65,
        speedTps: 58,
        ttftSec: 51.64,
        tokensM: 36.8,
        tokensEst: true
      },
      max: {
        aa: 57,
        timeMin: 11.2,
        costUsd: 1.01,
        speedTps: 60,
        ttftSec: 119.89,
        tokensM: 60.9,
        tokensEst: false
      }
    }
  },
  {
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    koName: "Claude Sonnet 5.5",
    shortName: "Sonnet 5.5",
    lab: "Anthropic",
    group: "frontier",
    accent: "#C86B43",
    releaseDate: "2026.09.28",
    context: "1M",
    inputPrice: 2.0,
    outputPrice: 10.0,
    defaultEffort: "max",
    aaUrl: "https://artificialanalysis.ai/models/claude-sonnet-5-5",
    tagline: "AA-Briefcase 1812 전체 1위 · 다만 Max 시 토큰 소모(335M) 매우 큼",
    bestFor: ["에이전트 지식업무", "빠른 출력(154 tok/s)"],
    efforts: {
      low: {
        aa: 26,
        timeMin: 2.6,
        costUsd: 0.51,
        speedTps: 135,
        ttftSec: 3.61,
        tokensM: 24.6,
        tokensEst: true
      },
      medium: {
        aa: 31,
        timeMin: 3.6,
        costUsd: 0.78,
        speedTps: 140,
        ttftSec: 5.07,
        tokensM: 35.3,
        tokensEst: true
      },
      high: {
        aa: 41,
        timeMin: 6.8,
        costUsd: 1.64,
        speedTps: 144,
        ttftSec: 12.95,
        tokensM: 68.5,
        tokensEst: true
      },
      xhigh: {
        aa: 50,
        timeMin: 13.5,
        costUsd: 4.09,
        speedTps: 151,
        ttftSec: 38.21,
        tokensM: 142.6,
        tokensEst: true
      },
      max: {
        aa: 55,
        timeMin: 31.0,
        costUsd: 10.02,
        speedTps: 154,
        ttftSec: 255.0,
        tokensM: 335,
        tokensEst: false
      }
    }
  },

  // --- Corner / Secondary Google Models (4 Argon & 3.8 Flash) ---
  {
    id: "gemini-4-argon",
    name: "Gemini 4 Argon",
    koName: "Gemini 4 아르곤",
    shortName: "4 아르곤",
    lab: "Google",
    group: "corner",
    accent: "#6B7280",
    symbol: "Ar",
    atomicNo: "18",
    releaseDate: "2026.09.30",
    context: "1M",
    inputPrice: 4.0,
    outputPrice: 20.0,
    defaultEffort: "high",
    aaUrl: "https://artificialanalysis.ai/models/gemini-4-argon",
    tagline: "초기 Gemini 4 프론티어 · 현재는 Hydrogen(Xhigh)이 더 싸고 빠르며 지능도 우위",
    note: "Low/Xhigh 미지원 · Neon과 Hydrogen 출시 이후 주력에서 후퇴",
    efforts: {
      medium: {
        aa: 48,
        timeMin: 24.1,
        costUsd: 8.63,
        speedTps: 69,
        ttftSec: 10.05,
        tokensM: 96,
        tokensEst: true
      },
      high: {
        aa: 51,
        timeMin: 24.4,
        costUsd: 7.06,
        speedTps: 80,
        ttftSec: 37.76,
        tokensM: 113,
        tokensEst: false
      }
    }
  },
  {
    id: "gemini-3-8-flash",
    name: "Gemini 3.8 Flash",
    koName: "Gemini 3.8 플래시",
    shortName: "3.8 플래시",
    lab: "Google",
    group: "corner",
    accent: "#8A857B",
    symbol: "Fl",
    atomicNo: "3.8",
    releaseDate: "2026.09.02",
    context: "1M",
    inputPrice: 0.75,
    outputPrice: 3.75,
    defaultEffort: "high",
    aaUrl: "https://artificialanalysis.ai/models/gemini-3-8-flash",
    tagline: "구세대 Flash · 단가는 싸지만 사고 토큰을 과도하게 써 실비용이 의외로 높음",
    note: "Low 작업시간·비용은 AA 미기재로 비례 추정치 표기",
    efforts: {
      low: {
        aa: 23,
        timeMin: 5.8,
        timeEst: true,
        costUsd: 2.8,
        costEst: true,
        speedTps: 103,
        ttftSec: 4.57,
        tokensM: 42,
        tokensEst: true
      },
      medium: {
        aa: 30,
        timeMin: 12.2,
        costUsd: 6.26,
        speedTps: 112,
        ttftSec: 15.34,
        tokensM: 94,
        tokensEst: true
      },
      high: {
        aa: 31,
        timeMin: 16.5,
        costUsd: 7.77,
        speedTps: 111,
        ttftSec: 19.58,
        tokensM: 126,
        tokensEst: false
      }
    }
  }
];

window.EFFORT_ORDER = ["low", "medium", "high", "xhigh", "max"];
window.EFFORT_LABELS = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Xhigh",
  max: "Max"
};
