// Only verbalize patterns we understand. Keep the original labels for review.
const people = ['anh','chị','em','bố','mẹ','bà nội','bà ngoại','ông nội','ông ngoại','cháu','cô','chú','bác','con gái','con trai'];
const drinks = ['nước','trà','cà phê','sữa','bia'];
const foods = ['phở','bún','bánh bao','bánh xèo','xôi','kem','mì gói','bánh chưng','bánh tét'];
const places = ['bệnh viện','chợ','siêu thị','công viên','nhà sách','trường học','nhà hàng','ngân hàng','quán cà phê'];
const activities = ['nghỉ ngơi','ngủ','học','làm việc','rửa tay','khám bệnh','nói chuyện','làm bài tập','bơi lội','giặt đồ'];
const independent = ['cảm ơn','xin lỗi','dừng lại','đồng ý','không cần'];
const objects: Record<string,string[]> = {
  uống: drinks, ăn: foods, đi: places, đọc: ['sách','báo cáo'], xem: ['tivi'],
  cần: [...drinks,...foods,'giúp đỡ','bác sĩ','taxi','điện thoại'],
  'không cần': [...drinks,...foods,'giúp đỡ','bác sĩ','taxi','điện thoại'],
  gọi: ['taxi','bác sĩ',...people],
};
export function liveSentence(labels: string[]): string | null {
  const words = labels.map(s => s.normalize('NFC').trim().toLocaleLowerCase('vi'));
  const finish = (s: string) => s.charAt(0).toUpperCase() + s.slice(1) + '.';
  if (words.length === 1 && independent.includes(words[0])) return finish(words[0]);
  if (words.length === 2) {
    const noun = words.find(w => ['khăn quàng cổ','cái áo','cái quần','túi xách','ba lô'].includes(w));
    const adj = words.find(w => ['dài','ngắn','mới','cũ','sạch sẽ'].includes(w));
    if (noun && adj) return finish(noun + ' ' + adj);
    if (['cảm ơn','xin lỗi'].includes(words[0]) && people.includes(words[1])) return finish(words.join(' '));
  }
  const subject = people.includes(words[0]) ? words.shift() : '';
  const modal = ['muốn','thích','không nên'].includes(words[0]) ? words.shift() : '';
  const [verb, obj] = words;
  const pair = words.length === 2 && Object.hasOwn(objects, verb) && objects[verb].includes(obj);
  const single = words.length === 1 && (activities.includes(verb) ||
    (!!subject && !modal && ['mệt','khỏe','bận','lạnh','nóng','cười','khóc'].includes(verb)));
  if ((!subject && !modal && !['cần','không cần'].includes(verb)) || !(pair || single)) return null;
  return finish([subject, modal, ...words].filter(Boolean).join(' '));
}
