import {initialProject,makeBlock,uid,type BlockKind,type Project} from '../../src/model';
import type {Language} from '../../src/i18n';

/** A small furniture brand: a filled desktop page and a mobile page, placed side by side on the space. */
export function sampleProject(language:Language):Project{
  const p=initialProject();
  const ko=language==='ko';
  p.name=ko?'빛공방 · 샘플':'Light Atelier · Sample';
  p.brief=ko?'따뜻하고 에디토리얼한 조명 브랜드. 자연 소재, 사려 깊은 오브제, 조금 느린 생활.':'A warm, editorial lighting brand. Natural materials, thoughtful objects, and a slower way of living.';
  p.contentLanguage=language;
  const home=p.pages[0];
  const mobileId=uid();
  const mobile={id:mobileId,name:ko?'모바일':'Mobile',blocks:(['navigation','hero','cta','footer'] as BlockKind[]).map(k=>makeBlock(k,true))};
  p.pages.push(mobile);
  p.space={frames:{[home.id]:{x:0,y:0,preset:'desktop'},[mobileId]:{x:1600,y:0,preset:'mobile'}}};
  return p;
}
