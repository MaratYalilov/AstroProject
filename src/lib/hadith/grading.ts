// Shared by the reader and search. Classify the leading assessment, not words in its caveats.
export const gradeOptions = [
  { id: 'sahih', label: 'Достоверный (сахих)' },
  { id: 'hasan-sahih', label: 'Хороший-достоверный (хасан-сахих)' },
  { id: 'hasan', label: 'Хороший (хасан)' },
  { id: 'daif', label: 'Слабый (да‘иф)' },
  { id: 'very-daif', label: 'Очень слабый' },
  { id: 'munkar', label: 'Отвергаемый (мункар)' },
  { id: 'shadh', label: 'Отклоняющийся (шазз)' },
  { id: 'mawdu', label: 'Выдуманный (мавду‘)' },
  { id: 'mixed', label: 'Разные оценки' },
  { id: 'other', label: 'Другая оценка' },
  { id: 'ungraded', label: 'Без отдельной оценки' },
] as const;
export type GradeId = typeof gradeOptions[number]['id'];
export const searchGradeOptions = [
  { id: 'two-sahihs', label: 'Из двух Сахихов, кроме вступления' },
  ...gradeOptions,
] as const;
export type GradeFilterId = typeof searchGradeOptions[number]['id'];
export function isFromTwoSahihs(collection: string, book: number) {
  return collection === 'bukhari' || (collection === 'muslim' && book !== 0);
}
export function collectionMembership(collection: string, book: number): string | undefined {
  if (collection === 'muslim' && book === 0) return 'Из вступления к Сахиху Муслима';
}
export type HadithGrade = { author?: string; ru: string; ar: string; category: string };

const sahihCollectionGrade: HadithGrade = { ru: 'Достоверный (сахих)', ar: 'صحيح', category: 'sahih' };

export function recordGrades(collection: string, book: number, grades: HadithGrade[] = []) {
  if (!grades.length && isFromTwoSahihs(collection, book)) return [sahihCollectionGrade];
  return grades;
}

export function gradeLabel(id: string) {
  return gradeOptions.find(option => option.id === id)?.label ?? 'Другая оценка';
}

export function gradingInfo(grades: HadithGrade[] = []) {
  const stored = new Set(grades.map(grade => grade.category));
  const categories = gradeOptions
    .filter(({ id }) => id !== 'other' && id !== 'mixed' && id !== 'ungraded' && stored.has(id))
    .map(({ id }) => id);
  const category: GradeId = categories.length > 1 ? 'mixed' : categories[0] ?? (grades.length ? 'other' : 'ungraded');
  return { category, filterCategories: category === 'mixed' ? [category, ...categories] : [category] };
}

export function displayGrades(grades: HadithGrade[] = []) {
  const russian = new Set<string>();
  const arabic = new Set<string>();
  return grades.map(grade => {
    if (grade.author) return grade;
    const ru = russian.has(grade.ru) ? '' : grade.ru;
    const ar = arabic.has(grade.ar) ? '' : grade.ar;
    russian.add(grade.ru);
    arabic.add(grade.ar);
    return { ...grade, ru, ar };
  }).filter(grade => grade.ru || grade.ar);
}
