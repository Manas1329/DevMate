import { describe, expect, it } from 'vitest';
import { parseClass, spliceMethod } from '../../src/agent/workflows/javaMethods';

const source = [
  'public class Library {',
  '    private String note = "}";',
  '',
  '    // brace in a comment }',
  '    public int size() {',
  '        return 1;',
  '    }',
  '}',
  '// padding',
  '',
].join('\r\n');

describe('Java method editing', () => {
  it('finds methods despite braces in strings and comments', () => {
    expect(parseClass(source)?.methods.map((m) => m.name)).toEqual(['size']);
  });
  it('adds inside the class and keeps everything else', () => {
    const result = spliceMethod(source, 'public int countBooks() {\n    return 2;\n}\n');
    expect(parseClass(result)?.methods.map((m) => m.name)).toEqual(['size', 'countBooks']);
    expect(result).toContain('    public int countBooks() {\r\n        return 2;\r\n    }\r\n}\r\n// padding');
  });
  it('replaces one method, even if the model returns a whole class', () => {
    const result = spliceMethod(source, 'class Library {\n  public int size() {\n    return 9;\n  }\n}', 'size');
    expect(result).toContain('    public int size() {\r\n      return 9;\r\n    }\r\n}\r\n// padding');
    expect(result).not.toContain('return 1;');
  });
  it('refuses replies without exactly one usable method', () => {
    expect(() => spliceMethod(source, 'int x = 1;')).toThrow(/new method/);
    expect(() => spliceMethod(source, 'void other() {}', 'size')).toThrow(/size/);
  });
});
