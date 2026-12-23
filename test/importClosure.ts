import type { Template } from 'aws-cdk-lib/assertions';

/**
 * Logical IDs a resource depends on through Ref, GetAtt, Sub, DependsOn or Condition.
 * `cdk import` refuses a resource that depends on something not in the same import.
 */
export function dependenciesOf(template: Template, type: string, properties: object = {}): string[] {
  const found = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (key === 'Ref' && !String(child).startsWith('AWS::')) {
          found.add(String(child));
        } else if (key === 'Fn::GetAtt') {
          found.add(Array.isArray(child) ? String(child[0]) : String(child));
        } else if (key === 'Fn::Sub') {
          found.add(JSON.stringify(child));
        } else {
          visit(child);
        }
      }
    }
  };

  const resources = Object.values(template.findResources(type, { Properties: properties }));
  if (resources.length === 0) {
    throw new Error(`No ${type} in the template`);
  }
  for (const resource of resources) {
    visit(resource.Properties);
    [resource.DependsOn ?? [], resource.Condition ?? []].flat().forEach((id: string) => found.add(id));
  }
  return [...found];
}
