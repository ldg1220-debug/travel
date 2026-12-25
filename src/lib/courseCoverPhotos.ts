/**
 * 코스 도시 표지 실사진 출처 기록 — 작업지시서 2026-11-30 city-cover-photos.
 * 위키미디어 공용(CC0 · Public domain · CC BY · CC BY-SA)만. 채우는 방법: scripts/fetch-course-cover-photos.mjs.
 * 13개 색인 도시 모두 실사진이 있다(세부·홍콩은 2026-12-01 hk-cebu-cover 에서 가로 ≥1200·비율 ≥1.3 으로 완화해 추가). 사진이 없는 도시는 null —
 * 홈 카드는 같은 높이의 대체 칸을 그리고, 일러스트·다른 도시 사진으로 대체하지 않는다.
 */
export interface CourseCoverPhoto {
  /** 사이트 루트 기준 경로 — /course-covers/photos/{slug}.webp (1600×900) */
  src: string;
  credit: string;
  license: string;
  sourceUrl: string;
  /** 대표 명소(대체 텍스트용) */
  spot: string;
  /** 휴대폰(768px 미만) 가로 띠 표지(18:7)에서 잘리지 않게 할 세로 초점 — object-position 의 Y 값(예: "0%" = 위쪽, "50%" = 가운데).
   *  16:9 원본을 18:7 로 자르면 위아래 약 29% 가 가려진다. 대표 건물의 지붕·첨탑이 잘리지 않는 쪽을 도시마다 고른 값이다.
   *  768px 이상(md 16:9 · lg 16:7)에서는 쓰지 않고 이전처럼 object-center 다. */
  mobileFocus: string;
}

export const ALLOWED_COVER_LICENSES = /^(CC0 \/ Public domain|CC BY-SA [\d.]+|CC BY [\d.]+)$/;

export const COURSE_COVER_PHOTOS: Record<string, CourseCoverPhoto> = {
  도쿄: {"src": "/course-covers/photos/tokyo.webp", "credit": "Kakidai", "license": "CC BY-SA 3.0", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Asakusa_Sensoji_Kaminarimon_2012.JPG", "spot": "센소지 가미나리몬", "mobileFocus": "0%" },
  오사카: {"src": "/course-covers/photos/osaka.webp", "credit": "663highland", "license": "CC BY 2.5", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Osaka_Castle_02bs3200.jpg", "spot": "오사카 성", "mobileFocus": "0%" },
  후쿠오카: {"src": "/course-covers/photos/fukuoka.webp", "credit": "Hirho", "license": "CC BY-SA 4.0", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Seaside_Momochi_Seaside_Park_Fukuoka_Tower_and_Marizon_at_sunset_Sawara-ku_Fukuoka_20240116.jpg", "spot": "후쿠오카 타워", "mobileFocus": "0%" },
  방콕: {"src": "/course-covers/photos/bangkok.webp", "credit": "Diego Delso", "license": "CC BY-SA 3.0", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Templo_Wat_Arun,_Bangkok,_Tailandia,_2013-08-22,_DD_30.jpg", "spot": "왓 아룬", "mobileFocus": "0%" },
  다낭: {"src": "/course-covers/photos/danang.webp", "credit": "Thangphan", "license": "CC0 / Public domain", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Da_nang_dragon_bridge.jpg", "spot": "드래곤 브리지", "mobileFocus": "50%" },
  하노이: {"src": "/course-covers/photos/hanoi.webp", "credit": "Rolf Müller (User:Rolfmueller)", "license": "CC BY-SA 3.0", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Hoan_kiem_lake_turtle_tower_hanoi_2007_01.jpg", "spot": "호안끼엠 호수", "mobileFocus": "35%" },
  타이베이: {"src": "/course-covers/photos/taipei.webp", "credit": "Andrew Van Ova", "license": "CC BY 2.0", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Taipei_skyline_2014.jpg", "spot": "타이베이 101", "mobileFocus": "0%" },
  부산: {"src": "/course-covers/photos/busan.webp", "credit": "Glabb", "license": "CC0 / Public domain", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Gwangan_Bridge1.jpg", "spot": "광안대교", "mobileFocus": "50%" },
  제주: {"src": "/course-covers/photos/jeju.webp", "credit": "Basile Morin", "license": "CC BY-SA 4.0", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Hydrangea_macrophylla_in_front_of_Seongsan_Ilchulbong_volcano_at_blue_hour_in_Jeju_Island_South_Korea.jpg", "spot": "성산일출봉", "mobileFocus": "30%" },
  세부: {"src": "/course-covers/photos/cebu.webp", "credit": "LMP 2001", "license": "CC BY-SA 4.0", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Santo_Ni%C3%B1o_Basilica_Cebu_City_at_dawn_2026-07-12.jpg", "spot": "산토니뇨 성당", "mobileFocus": "10%" },
  홍콩: {"src": "/course-covers/photos/hongkong.webp", "credit": "Benh LIEU SONG (Flickr)", "license": "CC BY-SA 4.0", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Hong_Kong_Harbour_Night_2019-06-11.jpg", "spot": "빅토리아 하버 야경", "mobileFocus": "50%" },
  삿포로: {"src": "/course-covers/photos/sapporo.webp", "credit": "contri", "license": "CC BY-SA 4.0", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Odori_Park_in_Sapporo_-_Hokkaido_Prefecture_at_night_in_March_2026.jpg", "spot": "오도리 공원", "mobileFocus": "10%" },
  경주: {"src": "/course-covers/photos/gyeongju.webp", "credit": "Basile Morin", "license": "CC BY-SA 4.0", "sourceUrl": "https://commons.wikimedia.org/wiki/File:Bulguksa_temple_entrance_gate_stairs_flower_bed_and_blue_sky_in_Gyeongju_South_Korea.jpg", "spot": "불국사", "mobileFocus": "0%" },
};

/** 도시명 → 표지 사진 출처. 없는 도시는 null. */
export function courseCoverPhoto(city: string): CourseCoverPhoto | null {
  return COURSE_COVER_PHOTOS[city.trim()] ?? null;
}
