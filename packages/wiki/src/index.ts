/**
 * 凌波 Wiki(ADR-093 第三批):平台怎么用、名词是什么意思、点数怎么算。
 * 内容写在这个包里,网页(/wiki)和小秘书的 wiki_search 用的是同一份;会变的数字由调用方给的 WikiFacts 填。
 */
export * from "./meta";
export * from "./facts";
export * from "./parse";
export * from "./article";
export * from "./search";
