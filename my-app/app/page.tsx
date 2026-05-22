// app/page.tsx
"use client";

import { useState, useEffect, useRef } from "react";

interface CaseResult {
  id: string;
  success: boolean;
  message: string;
  actual: string;
  error?: string;
}

interface TestResult {
  success: boolean;
  caseResults: CaseResult[];
  logs: string[];
  globalError?: string;
}

interface TestCase {
  id: string;
  input: string;
  expected: string;
}

const PRESETS = {
  STRING: {
    label: "🔤 문자열 가공 (String)",
    code: `const camelToSnake = (str) => {
  if (!str) return '';
  return str.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase());
};`,
    testCases: [
      { id: "s1", input: "'camelCaseString'", expected: "'camel_case_string'" },
      { id: "s2", input: "'simple'", expected: "'simple'" },
      { id: "s3", input: "''", expected: "''" },
    ],
  },
  NUMBER: {
    label: "🔢 숫자 & 포맷 (Number)",
    code: `const formatPrice = (price) => {
  if (typeof price !== 'number') return '0';
  return price.toLocaleString('ko-KR') + '원';
};`,
    testCases: [
      { id: "n1", input: "15000", expected: "'15,000원'" },
      { id: "n2", input: "3000000", expected: "'3,000,000원'" },
      { id: "n3", input: "0", expected: "'0원'" },
    ],
  },
  ARRAY: {
    label: "📚 배열 필터링 (Array)",
    code: `const getActiveItems = (arr) => {
  if (!Array.isArray(arr)) return [];
  return arr.filter(item => item.active).map(item => item.id);
};`,
    testCases: [
      {
        id: "a1",
        input: "[{id: 1, active: true}, {id: 2, active: false}]",
        expected: "[1]",
      },
      { id: "a2", input: "[]", expected: "[]" },
      { id: "a3", input: "null", expected: "[]" },
    ],
  },
  OBJECT: {
    label: "📦 객체 유틸 (Object/JSON)",
    code: `const pickUserFields = (userObj) => {
  if (!userObj) return {};
  const { id, nickname, role = 'guest' } = userObj;
  return { id, nickname, role };
};`,
    testCases: [
      {
        id: "o1",
        input: "{ id: 'u_01', nickname: 'Luka', email: 'test@test.com' }",
        expected: "{ id: 'u_01', nickname: 'Luka', role: 'guest' }",
      },
      {
        id: "o2",
        input: "{ id: 'u_02', nickname: 'Bada', role: 'admin' }",
        expected: "{ id: 'u_02', nickname: 'Bada', role: 'admin' }",
      },
    ],
  },
  LODASH_TEST: {
    label: "⚡ 로다시 검증 (Lodash)",
    code: `const processNestedArray = (arr) => {
  // 주입된 _ (Lodash)를 활용해 deep flatten 및 중복 제거를 가뿐하게 수행합니다.
  const flat = _.flattenDeep(arr);
  return _.uniq(flat);
};`,
    testCases: [
      { id: "l1", input: "[1, [2, [3, 2, 1]], [4]]", expected: "[1, 2, 3, 4]" },
    ],
  },

  LODASH_DEBULLK: {
    label: "⚡ 로다시 배열 가공 (Lodash)",
    code: `const processNestedArray = (arr) => {
  // 💡 체크박스가 켜지면 주입된 _ (Lodash)를 활용해
  // 중첩 배열을 평탄화하고 중복 원소를 깔끔하게 제거합니다.
  const flat = _.flattenDeep(arr);
  return _.uniq(flat);
};`,
    testCases: [
      {
        id: "ld1",
        // 💡 겉에 대괄호 지시어를 한 번 더 감싸서 하나의 '배열 인자'임을 명시합니다.
        input: "[[1, [2, [3, 2, 1]], [4, [1, 5]]]]",
        expected: "[1, 2, 3, 4, 5]",
      },
    ],
  },

  LODASH_GROUP: {
    label: "⚡ 로다시 그룹화 (GroupBy)",
    code: `const groupUsersByRole = (users) => {
  // 💡 복잡한 객체 배열도 로다시의 groupBy를 쓰면 
  // 특정 키 기준으로 단 한 줄만에 그룹핑할 수 있습니다.
  return _.groupBy(users, 'role');
};`,
    testCases: [
      {
        id: "lg1",
        input: `[
          { id: 1, name: 'Bada', role: 'admin' },
          { id: 2, name: 'Luka', role: 'developer' },
          { id: 3, name: 'Kim', role: 'admin' }
        ]`,
        expected: `{
          admin: [{ id: 1, name: 'Bada', role: 'admin' }, { id: 3, name: 'Kim', role: 'admin' }],
          developer: [{ id: 2, name: 'Luka', role: 'developer' }]
        }`,
      },
    ],
  },
};

const getLocalStorageValue = <T,>(key: string, defaultValue: T): T => {
  if (typeof window === "undefined") return defaultValue;
  const saved = localStorage.getItem(key);
  if (!saved) return defaultValue;
  try {
    return JSON.parse(saved) as T;
  } catch {
    return saved as unknown as T;
  }
};

export default function Home() {
  const [code, setCode] = useState<string>(() =>
    getLocalStorageValue("sandbox_code", PRESETS.STRING.code),
  );
  const [testCases, setTestCases] = useState<TestCase[]>(() =>
    getLocalStorageValue("sandbox_cases", PRESETS.STRING.testCases),
  );
  const [useLodash, setUseLodash] = useState<boolean>(() =>
    getLocalStorageValue("sandbox_lodash", false),
  );
  const [isLoaded, setIsLoaded] = useState(false);

  const [result, setResult] = useState<TestResult>();
  const [isRunning, setIsRunning] = useState(false);
  const workerRef = useRef<Worker | null>(null);

  useEffect(() => {
    const frameId = requestAnimationFrame(() => {
      setIsLoaded(true);
    });
    return () => cancelAnimationFrame(frameId);
  }, []);

  useEffect(() => {
    if (!isLoaded) return;
    localStorage.setItem("sandbox_code", code);
    localStorage.setItem("sandbox_cases", JSON.stringify(testCases));
    localStorage.setItem("sandbox_lodash", JSON.stringify(useLodash));
  }, [code, testCases, useLodash, isLoaded]);

  useEffect(() => {
    workerRef.current = new Worker(
      new URL("../workers/test-runner.worker.ts", import.meta.url),
    );

    workerRef.current.onmessage = (e: MessageEvent) => {
      setResult(e.data as TestResult);
      setIsRunning(false);
    };

    return () => workerRef.current?.terminate();
  }, []);

  const handleClearStorage = () => {
    if (
      confirm(
        "스토리지에 저장된 캐시를 전면 초기화하고 첫 프리셋으로 되돌리겠습니까?",
      )
    ) {
      localStorage.removeItem("sandbox_code");
      localStorage.removeItem("sandbox_cases");
      localStorage.removeItem("sandbox_lodash");
      setCode(PRESETS.STRING.code);
      setTestCases(PRESETS.STRING.testCases);
      setUseLodash(false);
      setResult(undefined);
      window.location.reload();
    }
  };

  const loadPreset = (presetKey: keyof typeof PRESETS) => {
    if (
      confirm(
        "현재 작성 중인 코드와 테스트 케이스가 선택한 프리셋으로 교체됩니다. 진행하시겠습니까?",
      )
    ) {
      setCode(PRESETS[presetKey].code);
      setTestCases(PRESETS[presetKey].testCases);
      setResult(undefined);
      if (presetKey === "LODASH_TEST") {
        setUseLodash(true);
      }
    }
  };

  const addTestCase = () => {
    const newId = Math.random().toString(36).substring(7);
    setTestCases([...testCases, { id: newId, input: "", expected: "" }]);
  };

  const removeTestCase = (id: string) => {
    if (testCases.length === 1)
      return alert("최소 하나의 테스트 케이스는 필요합니다.");
    setTestCases(testCases.filter((tc) => tc.id !== id));
  };

  const updateTestCase = (
    id: string,
    field: "input" | "expected",
    value: string,
  ) => {
    setTestCases(
      testCases.map((tc) => (tc.id === id ? { ...tc, [field]: value } : tc)),
    );
  };

  const handleVerify = () => {
    if (!workerRef.current) return;
    setIsRunning(true);
    setResult({ success: false, caseResults: [], logs: [] });
    // 💡 워커팩토리에 라이브러리 활성화 유무 상태값(useLodash)을 함께 동봉합니다.
    workerRef.current.postMessage({
      code,
      testCases,
      libs: {
        lodash: useLodash,
      },
    });
  };

  if (!isLoaded)
    return (
      <div className="p-4 sm:p-8 text-slate-400 font-mono text-xs">
        샌드박스 가동 중...
      </div>
    );

  return (
    <main className="min-h-screen bg-slate-900 text-slate-100 p-4 sm:p-6 md:p-8 font-sans">
      <header className="mb-6 flex flex-col sm:flex-row justify-between items-start gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-indigo-400 mb-1">
            🛠️ Dynamic Frontend Method Tester
          </h1>
          <p className="text-slate-400 text-xs max-w-2xl leading-relaxed">
            실무 특화형 메서드 샌드박스입니다. 프리셋을 선택하거나 코드를
            자유롭게 주입하여 QA 속도를 높이세요.
          </p>
        </div>
        <button
          onClick={handleClearStorage}
          className="w-full sm:w-auto px-3 py-1.5 bg-rose-950/40 hover:bg-rose-900/60 border border-rose-800/40 rounded-lg text-rose-300 text-xs font-semibold transition-all shadow-sm text-center shrink-0"
        >
          🧹 스토리지 초기화
        </button>
      </header>

      {/* 프리셋 섹션 */}
      <div className="mb-4">
        <span className="text-xs font-semibold text-slate-500 block mb-2">
          ⚡ 원클릭 실무 타입별 프리셋 로드
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2">
          {(Object.keys(PRESETS) as Array<keyof typeof PRESETS>).map((key) => (
            <button
              key={key}
              onClick={() => loadPreset(key)}
              className="p-3 bg-slate-800/80 hover:bg-indigo-950/60 border border-slate-700/60 hover:border-indigo-500/50 rounded-xl text-left text-xs transition-all font-medium flex items-center justify-between group shadow-sm min-w-0"
            >
              <span className="truncate mr-1">{PRESETS[key].label}</span>
              <span className="text-slate-500 group-hover:text-indigo-400 text-[10px] shrink-0">
                ➔
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 💡 새로 추가된 외부 라이브러리 체크박스 토글 제어 영역 */}
      <div className="mb-6 bg-slate-950/40 border border-slate-800/80 rounded-xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-[11px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded font-mono font-semibold">
            DEPENDENCIES
          </span>
          <p className="text-slate-400 text-xs">
            함수 내부에서 호출하여 검증할 외부 모듈을 선택하세요.
          </p>
        </div>

        <label className="flex items-center gap-3 bg-slate-900 border border-slate-700/60 hover:border-indigo-500/60 p-2 px-4 rounded-xl cursor-pointer select-none transition-all shadow-sm w-full sm:w-auto">
          <input
            type="checkbox"
            checked={useLodash}
            onChange={(e) => setUseLodash(e.target.checked)}
            className="w-4 h-4 rounded text-indigo-600 bg-slate-950 border-slate-700 focus:ring-indigo-500 font-mono accent-indigo-500 cursor-pointer"
          />
          <div className="flex flex-col">
            <span className="text-xs font-bold text-slate-200 font-mono">
              Lodash (_)
            </span>
            <span className="text-[10px] text-slate-500 font-mono">
              v4.17.21 loaded
            </span>
          </div>
        </label>
      </div>

      {/* 소스코드 에디터 */}
      <div className="flex flex-col gap-2 mb-6">
        <label className="text-sm font-semibold text-slate-400">
          📝 내 커스텀 메서드 소스코드
        </label>
        <textarea
          className="w-full h-44 p-4 bg-slate-950 border border-slate-800 rounded-xl font-mono text-sm text-emerald-400 focus:outline-none focus:border-indigo-500 shadow-inner resize-y"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </div>

      {/* 테스트 케이스 콘테이너 */}
      <div className="mb-6 bg-slate-800/40 p-4 sm:p-6 rounded-xl border border-slate-800">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-sm font-semibold text-slate-300">
            ⚙️ 동적 테스트 케이스 설정
          </h2>
          <button
            onClick={addTestCase}
            className="px-3 py-1 bg-indigo-600/20 hover:bg-indigo-600/40 text-indigo-300 border border-indigo-500/30 rounded text-xs transition-colors font-medium"
          >
            ➕ 케이스 추가
          </button>
        </div>

        <div className="space-y-3">
          {testCases.map((tc, index) => (
            <div
              key={tc.id}
              className="flex flex-col md:flex-row gap-3 items-start md:items-center bg-slate-900/60 p-4 md:p-3 rounded-xl border border-slate-800 relative group"
            >
              <div className="flex justify-between items-center w-full md:w-auto shrink-0">
                <span className="text-xs font-bold text-slate-500 w-16">
                  Case {index + 1}
                </span>
                <button
                  onClick={() => removeTestCase(tc.id)}
                  className="md:hidden text-slate-500 hover:text-rose-400 text-sm p-1"
                  aria-label="Remove case"
                >
                  ✕
                </button>
              </div>

              <div className="w-full flex-1 flex flex-col sm:flex-row gap-2">
                <div className="flex-1 flex flex-col gap-1">
                  <span className="text-[10px] text-slate-500 font-medium sm:hidden pl-1">
                    Input Arguments
                  </span>
                  <input
                    type="text"
                    placeholder="입력 인자값 (예: [1, 2] 또는 'hello')"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 md:py-1.5 text-xs font-mono text-indigo-300 focus:outline-none focus:border-indigo-500"
                    value={tc.input}
                    onChange={(e) =>
                      updateTestCase(tc.id, "input", e.target.value)
                    }
                  />
                </div>

                <span className="hidden sm:flex text-slate-600 items-center justify-center px-1">
                  ➔
                </span>

                <div className="flex-1 flex flex-col gap-1">
                  <span className="text-[10px] text-slate-500 font-medium sm:hidden pl-1">
                    Expected Output
                  </span>
                  <input
                    type="text"
                    placeholder="기대 결과값 (예: 3 또는 'HELLO')"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 md:py-1.5 text-xs font-mono text-emerald-300 focus:outline-none focus:border-indigo-500"
                    value={tc.expected}
                    onChange={(e) =>
                      updateTestCase(tc.id, "expected", e.target.value)
                    }
                  />
                </div>
              </div>

              <button
                onClick={() => removeTestCase(tc.id)}
                className="hidden md:block text-slate-500 hover:text-rose-400 text-xs px-2 shrink-0 transition-colors"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* 실행 버튼 */}
      <button
        onClick={handleVerify}
        disabled={isRunning}
        className="w-full px-6 py-3 bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-800 font-semibold rounded-xl transition-all shadow-lg mb-6 text-sm active:scale-[0.99]"
      >
        {isRunning
          ? "브라우저 가상 런타임 검증 중..."
          : "🏁 실시간 동적 테스트 실행"}
      </button>

      {/* 결과창 */}
      <div className="bg-slate-950 p-4 sm:p-6 rounded-xl border border-slate-800 font-mono text-xs min-h-[120px]">
        <h3 className="text-slate-500 font-sans font-semibold mb-3 text-xs">
          📋 실시간 런타임 결과 피드:
        </h3>

        {!result && !isRunning && (
          <p className="text-slate-600 font-sans leading-relaxed">
            함수와 프리셋 데이터를 자유롭게 주입하고 실행을 누르세요.
          </p>
        )}
        {isRunning && (
          <p className="text-indigo-400 animate-pulse font-sans">
            메인 스레드 분리 영역에서 가상 어서션 구동 중...
          </p>
        )}

        {result && (
          <div className="space-y-3">
            {result.globalError ? (
              <div className="p-3 bg-rose-950/20 border border-rose-900/50 text-rose-400 rounded-lg break-all">
                💥 구문 에러 발생: {result.globalError}
              </div>
            ) : (
              <>
                <div
                  className={`text-sm font-bold leading-snug ${result.success ? "text-green-400" : "text-amber-400"}`}
                >
                  {result.success
                    ? "🎉 ALL PASSED: 모든 테스트를 통과했습니다!"
                    : "⚠️ 일부 케이스에서 기대값과 다른 결과가 도출되었습니다."}
                </div>

                <div className="grid grid-cols-1 gap-3">
                  {result.caseResults?.map((cr: CaseResult, i: number) => (
                    <div
                      key={cr.id}
                      className={`p-4 rounded-xl border text-xs flex flex-col gap-2.5 transition-all ${
                        cr.success
                          ? "bg-emerald-950/20 border-emerald-900/30 text-emerald-300"
                          : "bg-rose-950/20 border-rose-900/30 text-rose-300"
                      }`}
                    >
                      <div className="flex justify-between items-center font-bold">
                        <span className="break-all pr-2">
                          {cr.success ? "🟢 PASS" : "🔴 FAIL"} — {cr.message}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1 bg-black/40 p-3 rounded-lg font-mono text-[11px] border border-slate-900">
                        <div className="min-w-0">
                          <span className="text-slate-500 block mb-0.5 font-sans">
                            Expected (내가 적은 기대값)
                          </span>
                          <span className="text-slate-300 font-semibold break-all whitespace-pre-wrap">
                            {testCases[i]?.expected || (
                              <span className="text-slate-600 italic font-sans">
                                빈 값
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="border-t sm:border-t-0 sm:border-l border-slate-800/80 pt-2.5 sm:pt-0 sm:pl-3 min-w-0">
                          <span className="text-slate-500 block mb-0.5 font-sans">
                            Actual Output (실제 함수 리턴값)
                          </span>
                          <span
                            className={`break-all whitespace-pre-wrap font-bold ${
                              cr.success ? "text-emerald-400" : "text-rose-400"
                            }`}
                          >
                            {cr.actual}
                          </span>
                        </div>
                      </div>

                      {cr.error && (
                        <div className="text-[11px] text-rose-400/90 mt-1 pl-2 border-l-2 border-rose-500/50 break-all leading-relaxed">
                          🚨 {cr.error}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
