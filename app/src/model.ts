export type Model = (context: { place: string | null }) => Promise<unknown>;

export const sample: Model = async ({ place }) => ({
  action: place === '书店' ? 'shelve' : place === '家' ? 'tea' : 'pause',
});

// P0 的替身只能挑选动作，不能提供地点、事实、人物或写入指令。
export async function imagine(model: Model, place: string | null) {
  const result = await model({ place });
  if (result && typeof result === 'object' && 'action' in result && Object.keys(result).length === 1) {
    if (result.action === 'shelve' && place === '书店') return '在书店，他把一本放反了的书抽出来，翻了两页才放回去。';
    if (result.action === 'tea' && place === '家') return '在家，他捧起杯子，等茶凉了一点。';
    if (result.action === 'pause') return '他停了一会儿，揉了揉眼睛。';
  }
  throw new Error('Invalid scene');
}
