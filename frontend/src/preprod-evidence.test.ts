import {readFileSync} from "node:fs";
import {expect,it} from "vitest";
it("includes full preprod transaction hashes for the published evidence",()=>{
  const readme=readFileSync(new URL("../../README.md",import.meta.url),"utf8");
  for(const label of ["Campaign created and funded","Root published (`448c2999","Claim"]){
    const lines=readme.split("\n").filter(line=>line.startsWith("- "+label));
    expect(lines.some(line=>/https:\/\/preprod\.cardanoscan\.io\/transaction\/[a-f0-9]{64}\)/.test(line))).toBe(true);
  }
});
