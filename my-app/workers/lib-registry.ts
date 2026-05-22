// workers/lib-registry.ts
import _ from "lodash";
// import dayjs from "dayjs"; // 나중에 추가될 라이브러리들...

export const SUPPORTED_LIBRARIES = {
  lodash: {
    paramName: "_", // 유저 코드 스코프에 주입될 변수명
    instance: _, // 실제 라이브러리 인스턴스
  },
  // dayjs: {
  //   paramName: "dayjs",
  //   instance: dayjs,
  // },
} as const;

export type LibKey = keyof typeof SUPPORTED_LIBRARIES;

// 메인 스레드에서 받아올 활성화 플래그 타입 (e.g., { lodash: true, dayjs: false })
export type LibFlags = Record<LibKey, boolean>;
