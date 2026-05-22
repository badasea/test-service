// workers/test-runner.worker.ts
import _ from "lodash";
import { CaseResult } from "@/types";

interface TestCase {
  id: string;
  input: string;
  expected: string;
}

/**
 * 1️⃣ [의존성 주입 컨벤션] 지원하는 라이브러리 중앙 레지스트리
 * 새로운 라이브러리가 추가되면 이곳에 프로퍼티만 한 줄 추가하면 워커 본문은 수정할 필요가 없습니다.
 */
const SUPPORTED_LIBRARIES = {
  lodash: {
    paramName: "_", // 유저 소스코드 스코프 내부에서 접근할 변수명
    instance: _, // 실제 바인딩할 라이브러리 인스턴스
  },
} as const;

type LibKey = keyof typeof SUPPORTED_LIBRARIES;
type LibFlags = Record<LibKey, boolean>;

interface WorkerMessageData {
  code: string;
  testCases: TestCase[];
  libs?: LibFlags; // 💡 개별 useLodash 플래그 대신 libs: { lodash: true } 형태로 통합 수용
}

// JSON 안정성을 위한 전역 제네릭 검증 타입 정의
type UnknownJson =
  | string
  | number
  | boolean
  | null
  | { [key: string]: UnknownJson }
  | UnknownJson[];

// 가변 인자와 unknown 리턴을 가지는 명시적 함수 타입 정의
type TargetMethodFn = (...args: unknown[]) => unknown;

self.onmessage = (e: MessageEvent<WorkerMessageData>) => {
  if (!e || !e.data) return;

  const { code, testCases, libs = {} as LibFlags } = e.data;
  if (!code || !testCases) return;

  const logs: string[] = [];
  const originalLog = console.log;

  // console.log 오버라이딩 및 안전한 문자열 변환
  console.log = (...args: unknown[]) => {
    logs.push(
      args
        .map((arg) =>
          typeof arg === "object" && arg !== null
            ? JSON.stringify(arg)
            : String(arg),
        )
        .join(" "),
    );
  };

  try {
    /**
     * 2️⃣ [DI 레이어] 메인 스레드에서 요청한 활성화 플래그 기반으로 주입할 인자 배열들을 동적 빌드합니다.
     */
    const activeLibs = Object.entries(SUPPORTED_LIBRARIES).map(
      ([key, config]) => {
        const isEnabled = libs[key as LibKey] ?? false;
        return {
          paramName: config.paramName,
          instance: isEnabled ? config.instance : undefined,
        };
      },
    );

    const injectParamNames = activeLibs.map((l) => l.paramName); // e.g. ["_"]
    const injectInstances = activeLibs.map((l) => l.instance); // e.g. [ _ 객체 또는 undefined ]

    /**
     * 유저 소스코드에서 타겟 메서드를 안전하게 추출하는 샌드박스 헬퍼
     */
    const extractTargetMethod = (userCode: string): TargetMethodFn => {
      const cleanCode = userCode.trim();

      // 1. 일반 변수 할당식 식별자 매칭 (const fn = ...)
      const varMatch = cleanCode.match(
        /(?:const|let|var)\s+([a-zA-Z0-9_]+)\s*=/,
      );
      // 2. 기명 함수 선언문 매칭 (function fn(...) ...)
      const funcMatch = cleanCode.match(/function\s+([a-zA-Z0-9_]+)/);

      const fnName = (varMatch && varMatch[1]) || (funcMatch && funcMatch[1]);

      // 식별자(함수명)가 없을 경우 통째로 평가하여 익명 화살표 함수인지 검증
      if (!fnName) {
        // 💡 가변 인수 컨벤션을 사용해 동적으로 라이브러리 컨텍스트 주입
        const fn = new Function(...injectParamNames, `return (${cleanCode})`)(
          ...injectInstances,
        ) as unknown;

        if (typeof fn === "function") return fn as TargetMethodFn;
        throw new Error("검증할 올바른 함수를 찾을 수 없습니다.");
      }

      // 샌드박스 컨텍스트 내부 빌드 및 타겟 함수 인스턴스 반환
      // 💡 new Function(...params, body) 스펙을 사용해 확장형 주입 환경 제공
      const runnerFn = new Function(
        ...injectParamNames,
        `
        ${userCode};
        return ${fnName};
      `,
      );

      return runnerFn(...injectInstances) as TargetMethodFn;
    };

    const targetMethod = extractTargetMethod(code);

    if (typeof targetMethod !== "function") {
      throw new Error("검증할 올바른 함수를 찾을 수 없습니다.");
    }

    /**
     * 원시값 및 중첩 구조 객체/배열의 동등성을 비교하는 Deep Equal 함수
     */
    const isDeepEqual = (a: unknown, b: unknown): boolean => {
      if (a === b) return true;

      if (
        typeof a === "object" &&
        a !== null &&
        typeof b === "object" &&
        b !== null
      ) {
        const objA = a as Record<string, unknown>;
        const objB = b as Record<string, unknown>;

        const keysA = Object.keys(objA);
        const keysB = Object.keys(objB);

        if (keysA.length !== keysB.length) return false;

        return keysA.every((key) => isDeepEqual(objA[key], objB[key]));
      }

      return false;
    };

    /**
     * 런타임 문자열을 안전하게 자바스크립트 실행 가능 자원으로 평가하는 인터프리터
     */
    const safeEval = (script: string): unknown => {
      if (!script.trim()) return undefined;
      try {
        return new Function(`return (${script})`)();
      } catch {
        return script; // JSON 파싱 불가 구조일 경우 일반 문자열로 대체 평가
      }
    };

    // 테스트 케이스 실행 및 맵핑
    const caseResults: CaseResult[] = testCases.map((tc, index) => {
      const runCase = (inputStr: string): string => {
        const trimmed = inputStr.trim();
        let evaluatedInput: unknown[];

        try {
          // 다중 인자 주입 구조([1,2], [3,4])와 단일 배열 인자([[1,2,3]]) 구조를 완벽하게 분기 대응
          if (
            trimmed.startsWith("[") &&
            trimmed.endsWith("]") &&
            !trimmed.includes("], [")
          ) {
            evaluatedInput = [safeEval(trimmed)];
          } else if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
            evaluatedInput = safeEval(`[${trimmed}]`) as unknown[];
          } else {
            evaluatedInput = trimmed ? [safeEval(trimmed)] : [];
          }
        } catch {
          evaluatedInput = trimmed ? [safeEval(trimmed)] : [];
        }

        const result = targetMethod(...evaluatedInput) as UnknownJson;
        return typeof result === "object" && result !== null
          ? JSON.stringify(result)
          : String(result);
      };

      try {
        // 실제 유저 메서드 실행 및 결과 획득
        const actualStr = runCase(tc.input);
        const evaluatedExpected = safeEval(tc.expected);

        // 실제 리턴값과 기대값 동등성 검증
        const actualObj = safeEval(actualStr);
        const isPass = isDeepEqual(actualObj, evaluatedExpected);

        if (!isPass) {
          const expStr =
            typeof evaluatedExpected === "object" && evaluatedExpected !== null
              ? JSON.stringify(evaluatedExpected)
              : String(evaluatedExpected);
          throw new Error(`Expected ${expStr}, but received ${actualStr}`);
        }

        return {
          id: tc.id,
          success: true,
          message: `Case ${index + 1}: 통과`,
          actual: actualStr,
        };
      } catch (err: unknown) {
        // 에러 발생 시 예외 보존 및 Crash 대안 출력값 확보
        let crashActual = "Crashed";
        try {
          crashActual = runCase(tc.input);
        } catch {
          // 재수행마저 실패할 경우 기본값 격리
        }

        return {
          id: tc.id,
          success: false,
          message: `Case ${index + 1} 실패`,
          error: err instanceof Error ? err.message : String(err),
          actual: crashActual,
        };
      }
    });

    console.log = originalLog;

    self.postMessage({
      success: caseResults.every((r) => r.success),
      caseResults,
      logs,
    });
  } catch (error: unknown) {
    console.log = originalLog;
    const errorMessage = error instanceof Error ? error.message : String(error);
    self.postMessage({
      success: false,
      globalError: errorMessage,
      caseResults: [],
      logs,
    });
  }
};
