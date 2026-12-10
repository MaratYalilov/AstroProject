import { chapterSlug, titleWords } from '../hadith/paths';
import type { ReviewTopic, ReviewItem } from './types';

export const topicsRoot = '/quran/topics';
export const hadithTopicsPath = '/library/topics';
export const hadithTopicsId = 'hadith-topics';
export const hadithTopicSlug = (topic: { title_ru: string }) =>
  titleWords(topic.title_ru).join('-') || 'razdel';
export const hadithTopicPath = (topic: { title_ru: string }) =>
  `${hadithTopicsPath}/${hadithTopicSlug(topic)}`;
export const topicBookPath = (topic: Pick<ReviewTopic, 'id' | 'title'>) => `${topicsRoot}/topic/${chapterSlug({ id: topic.id, title_ru: topic.title })}`;
export function topicChapterPath(item: Pick<ReviewItem, 'id' | 'description'>, topic: Pick<ReviewTopic, 'id' | 'title'>) {
  const topicName = chapterSlug({ id: topic.id, title_ru: topic.title }).slice(topic.id.length + 1);
  return `${topicsRoot}/${topicName}/${chapterSlug({ id: item.id, title_ru: item.description })}`;
}
