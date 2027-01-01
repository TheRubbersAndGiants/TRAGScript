export type PrimitiveName =
  | "bool"
  | "byte"
  | "int"
  | "uint"
  | "long"
  | "ulong"
  | "float"
  | "double";

export interface PrimitiveType {
  kind: "primitive";
  name: PrimitiveName;
}

export interface StringType {
  kind: "string";
}

export interface DynamicType {
  kind: "dynamic";
}

export interface VoidType {
  kind: "void";
}

export interface NullType {
  kind: "null";
}

export interface ErrorType {
  kind: "error";
}

export interface ArrayType {
  kind: "array";
  element: Type;
}

export interface ObjectType {
  kind: "object";
  fields: Map<string, Type>;
}

export interface FunctionType {
  kind: "function";
  params: Type[];
  /** Number of leading arguments that must be supplied (for defaults). */
  minArgs: number;
  /** True when the final parameter is a rest parameter (`...args`). */
  rest?: boolean;
  returnType: Type;
}

export interface InstanceType {
  kind: "instance";
  /** Display name used in diagnostics. */
  name: string;
  /** Module-qualified identity; defaults to `name` for single-file programs. */
  id: string;
  base?: InstanceType;
}

export interface NullableType {
  kind: "nullable";
  inner: Type;
}

export interface InterfaceTypeMember {
  name: string;
  type: Type;
  optional?: boolean;
}

export interface InterfaceType {
  kind: "interface";
  name: string;
  id: string;
  members: Map<string, InterfaceTypeMember>;
}

export type Type =
  | PrimitiveType
  | StringType
  | DynamicType
  | VoidType
  | NullType
  | ErrorType
  | ArrayType
  | ObjectType
  | FunctionType
  | InstanceType
  | NullableType
  | InterfaceType;

function primitive(name: PrimitiveName): PrimitiveType {
  return { kind: "primitive", name };
}

export const BOOL = primitive("bool");
export const BYTE = primitive("byte");
export const INT = primitive("int");
export const UINT = primitive("uint");
export const LONG = primitive("long");
export const ULONG = primitive("ulong");
export const FLOAT = primitive("float");
export const DOUBLE = primitive("double");

export const STRING: StringType = { kind: "string" };
export const DYNAMIC: DynamicType = { kind: "dynamic" };
export const VOID: VoidType = { kind: "void" };
export const NULL: NullType = { kind: "null" };
export const ERROR_TYPE: ErrorType = { kind: "error" };

export const NAMED_TYPES: Readonly<Record<string, Type>> = {
  bool: BOOL,
  byte: BYTE,
  int: INT,
  uint: UINT,
  long: LONG,
  ulong: ULONG,
  float: FLOAT,
  double: DOUBLE,
  String: STRING,
  // Ambient typed-array / binary buffer types (browser/JS runtime globals).
  ArrayBuffer: DYNAMIC,
  DataView: DYNAMIC,
  Uint8Array: DYNAMIC,
  Int8Array: DYNAMIC,
  Uint16Array: DYNAMIC,
  Int16Array: DYNAMIC,
  Uint32Array: DYNAMIC,
  Int32Array: DYNAMIC,
  Float32Array: DYNAMIC,
  Float64Array: DYNAMIC,
};

export function arrayType(element: Type): ArrayType {
  return { kind: "array", element };
}

export function objectType(fields: Map<string, Type>): ObjectType {
  return { kind: "object", fields };
}

export function functionType(
  params: Type[],
  returnType: Type,
  minArgs = params.length,
  rest = false,
): FunctionType {
  return rest
    ? { kind: "function", params, minArgs, returnType, rest }
    : { kind: "function", params, minArgs, returnType };
}

export function instanceType(
  name: string,
  base?: InstanceType,
  id = name,
): InstanceType {
  return base ? { kind: "instance", name, id, base } : { kind: "instance", name, id };
}

export function interfaceType(name: string, members: Map<string, InterfaceTypeMember>, id = name): InterfaceType {
  return { kind: "interface", name, id, members };
}

export function nullableType(inner: Type): Type {
  if (
    inner.kind === "nullable" ||
    inner.kind === "dynamic" ||
    inner.kind === "error" ||
    inner.kind === "void"
  ) {
    return inner;
  }
  if (inner.kind === "null") return DYNAMIC;
  return { kind: "nullable", inner };
}

export function isNullableType(type: Type): type is NullableType {
  return type.kind === "nullable";
}

/** Strips a nullable wrapper when present. */
export function nonNullableType(type: Type): Type {
  return type.kind === "nullable" ? type.inner : type;
}

export function isReferenceType(type: Type): boolean {
  return (
    type.kind === "string" ||
    type.kind === "array" ||
    type.kind === "object" ||
    type.kind === "function" ||
    type.kind === "instance"
  );
}

function needsArrayElementParens(type: Type): boolean {
  return type.kind === "function";
}

export function typeToString(type: Type): string {
  switch (type.kind) {
    case "primitive":
      return type.name;
    case "string":
      return "String";
    case "dynamic":
      return "*";
    case "void":
      return "void";
    case "null":
      return "null";
    case "error":
      return "<error>";
    case "array": {
      const element = typeToString(type.element);
      return `${needsArrayElementParens(type.element) ? `(${element})` : element}[]`;
    }
    case "object": {
      const fields: string[] = [];
      for (const [name, fieldType] of type.fields) {
        fields.push(`${name}: ${typeToString(fieldType)}`);
      }
      return fields.length > 0 ? `{ ${fields.join(", ")} }` : "{}";
    }
    case "function": {
      const params = type.params.map((param, index) =>
        type.rest && index === type.params.length - 1 ? `...${typeToString(param)}` : typeToString(param),
      );
      return `(${params.join(", ")}) => ${typeToString(type.returnType)}`;
    }
    case "instance":
      return type.name;
    case "interface":
      return type.name;
    case "nullable": {
      const inner = typeToString(type.inner);
      return type.inner.kind === "function" ? `(${inner})?` : `${inner}?`;
    }
  }
}

export function typesEqual(a: Type, b: Type): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;

  switch (a.kind) {
    case "primitive":
      return b.kind === "primitive" && a.name === b.name;
    case "array":
      return b.kind === "array" && typesEqual(a.element, b.element);
    case "object": {
      if (b.kind !== "object" || a.fields.size !== b.fields.size) return false;
      for (const [name, fieldType] of a.fields) {
        const other = b.fields.get(name);
        if (!other || !typesEqual(fieldType, other)) return false;
      }
      return true;
    }
    case "function": {
      if (b.kind !== "function" || a.params.length !== b.params.length) return false;
      if (a.minArgs !== b.minArgs) return false;
      if (Boolean(a.rest) !== Boolean(b.rest)) return false;
      if (!typesEqual(a.returnType, b.returnType)) return false;
      return a.params.every((param, index) => typesEqual(param, b.params[index]!));
    }
    case "instance":
      return b.kind === "instance" && a.id === b.id;
    case "interface": {
      if (b.kind !== "interface" || a.id !== b.id) return false;
      if (a.members.size !== b.members.size) return false;
      for (const [name, m] of a.members) {
        const o = b.members.get(name);
        if (!o || !typesEqual(m.type, o.type) || Boolean(m.optional) !== Boolean(o.optional)) return false;
      }
      return true;
    }
    case "nullable":
      return b.kind === "nullable" && typesEqual(a.inner, b.inner);
    default:
      return true;
  }
}

export function isPrimitive(type: Type): type is PrimitiveType {
  return type.kind === "primitive";
}

export function isNumeric(type: Type): type is PrimitiveType {
  return type.kind === "primitive" && type.name !== "bool";
}

export function isIntegral(type: Type): type is PrimitiveType {
  return (
    type.kind === "primitive" &&
    (type.name === "byte" ||
      type.name === "int" ||
      type.name === "uint" ||
      type.name === "long" ||
      type.name === "ulong")
  );
}

export function isString(type: Type): boolean {
  return type.kind === "string";
}

export function isBool(type: Type): boolean {
  return type.kind === "primitive" && type.name === "bool";
}

export function isDynamic(type: Type): boolean {
  return type.kind === "dynamic";
}

export function isFunctionType(type: Type): type is FunctionType {
  return type.kind === "function";
}

/**
 * Least upper bound for numeric primitive types under AS4's widening rules.
 * Returns null when no single numeric type is an unambiguous common type
 * (for example, long + ulong).
 */
export function numericLUB(a: PrimitiveType, b: PrimitiveType): PrimitiveType | null {
  if (a.name === "bool" || b.name === "bool") return null;
  if (a.name === b.name) return a;

  if (a.name === "byte") return b;
  if (b.name === "byte") return a;

  if (a.name === "double" || b.name === "double") return DOUBLE;
  if (a.name === "float" || b.name === "float") return FLOAT;

  // Integral types narrower than 64 bits.
  if (a.name === "ulong" || b.name === "ulong") {
    const other = a.name === "ulong" ? b : a;
    if (other.name === "ulong" || other.name === "uint") return ULONG;
    return null;
  }

  if (a.name === "long" || b.name === "long") return LONG;

  if (
    (a.name === "int" && b.name === "uint") ||
    (a.name === "uint" && b.name === "int")
  ) {
    return LONG;
  }

  return null;
}

function commonInstanceType(a: InstanceType, b: InstanceType): InstanceType | null {
  const aChain: InstanceType[] = [];
  for (let current: InstanceType | undefined = a; current; current = current.base) {
    aChain.push(current);
  }
  for (let current: InstanceType | undefined = b; current; current = current.base) {
    const match = aChain.find((candidate) => candidate.id === current!.id);
    if (match) return match;
  }
  return null;
}

export function joinTypes(a: Type, b: Type): Type | null {
  if (a.kind === "error" || b.kind === "error") return ERROR_TYPE;
  if (typesEqual(a, b)) return a;
  if (a.kind === "dynamic" || b.kind === "dynamic") return DYNAMIC;

  if (a.kind === "null") return b.kind === "nullable" || isReferenceType(b) ? b : null;
  if (b.kind === "null") return a.kind === "nullable" || isReferenceType(a) ? a : null;

  if (a.kind === "nullable" || b.kind === "nullable") {
    const innerA = a.kind === "nullable" ? a.inner : a;
    const innerB = b.kind === "nullable" ? b.inner : b;
    const joinedInner = joinTypes(innerA, innerB);
    if (!joinedInner) return null;
    if (joinedInner.kind === "dynamic") return DYNAMIC;
    return nullableType(joinedInner);
  }

  if (a.kind === "primitive" && b.kind === "primitive") {
    return numericLUB(a, b);
  }

  if (a.kind === "array" && b.kind === "array") {
    const element = joinTypes(a.element, b.element);
    return element ? arrayType(element) : null;
  }

  if (a.kind === "instance" && b.kind === "instance") {
    return commonInstanceType(a, b);
  }

  if (a.kind === "object" && b.kind === "object") {
    const fields = new Map<string, Type>();
    for (const [name, type] of a.fields) {
      const other = b.fields.get(name);
      if (other === undefined) continue;
      const joined = joinTypes(type, other);
      if (!joined) return null;
      fields.set(name, joined);
    }
    return objectType(fields);
  }

  return null;
}

export interface NumericLiteralValue {
  value: number;
  /** True for literals written with a decimal point or exponent. */
  isFloat: boolean;
}

const INT_MAX = 2_147_483_647;
const UINT_MAX = 4_294_967_295;
const TWO_24 = 16_777_216;
const TWO_31 = 2_147_483_648;
const TWO_53 = 9_007_199_254_740_992;
const TWO_63 = 9_223_372_036_854_775_808;

function isIntegerLiteral(literal: NumericLiteralValue | undefined): literal is NumericLiteralValue {
  return literal !== undefined && !literal.isFloat;
}

/**
 * Returns true if a value of `source` may flow to a location of `target`
 * without an explicit cast. `literal` is supplied when the source expression
 * is a numeric literal (optionally negated), enabling AS4's statically checked
 * conditional conversions.
 */
export function isAssignable(
  source: Type,
  target: Type,
  literal?: NumericLiteralValue,
): boolean {
  if (source.kind === "error" || target.kind === "error") return true;

  if (source.kind === "void" || target.kind === "void") {
    return source.kind === "void" && target.kind === "void";
  }

  if (typesEqual(source, target)) return true;
  if (target.kind === "dynamic") return true;
  if (source.kind === "dynamic") return true;

  if (target.kind === "nullable") {
    if (source.kind === "null") return true;
    if (source.kind === "nullable") return isAssignable(source.inner, target.inner);
    return isAssignable(source, target.inner);
  }
  if (source.kind === "nullable") {
    // A nullable value cannot be assigned to a non-nullable target without a check.
    return false;
  }

  if (source.kind === "null") return isReferenceType(target);

  if (source.kind === "array" && target.kind === "array") {
    return isAssignable(source.element, target.element);
  }

  if (source.kind === "object" && target.kind === "object") {
    for (const [name, targetField] of target.fields) {
      const sourceField = source.fields.get(name);
      if (!sourceField) return false;
      if (!isAssignable(sourceField, targetField)) return false;
    }
    return true;
  }

  if (target.kind === "interface") {
    if (source.kind === "interface") {
      if (source.id === target.id) return true;
      for (const [name, member] of target.members) {
        const got = source.members.get(name);
        if (!got) return false;
        if (!isAssignable(got.type, member.type)) return false;
      }
      return true;
    }
    if (source.kind === "object") {
      for (const [name, member] of target.members) {
        const got = source.fields.get(name);
        if (!got) return false;
        if (!isAssignable(got, member.type)) return false;
      }
      return true;
    }
    // instance->interface: handled by checker for structural conformance.
    return false;
  }

  if (source.kind === "instance" && target.kind === "instance") {
    for (let current: InstanceType | undefined = source; current; current = current.base) {
      if (current.id === target.id) return true;
    }
    return false;
  }

  if (source.kind === "function" && target.kind === "function") {
    // A function value may be used where `target` is expected only if it can
    // accept every call shape allowed by `target` and return a compatible value.
    if (target.params.length > source.params.length) return false;
    if (source.minArgs > target.minArgs) return false;
    for (let i = 0; i < target.params.length; i++) {
      if (!isAssignable(target.params[i]!, source.params[i]!)) return false;
    }
    return isAssignable(source.returnType, target.returnType);
  }

  if (source.kind === "string" || target.kind === "string") return false;

  if (source.kind !== "primitive" || target.kind !== "primitive") return false;

  const from = source.name;
  const to = target.name;

  if (from === "bool" || to === "bool") return false;
  if (from === to) return true;

  switch (from) {
    case "byte":
      return ["int", "uint", "long", "ulong", "float", "double"].includes(to);
    case "int":
      if (to === "long" || to === "double") return true;
      if (to === "float") {
        return (
          isIntegerLiteral(literal) &&
          literal.value >= -TWO_24 &&
          literal.value < TWO_24
        );
      }
      if (to === "uint" || to === "ulong") {
        return isIntegerLiteral(literal) && literal.value >= 0 && literal.value <= UINT_MAX;
      }
      return false;
    case "uint":
      if (to === "long" || to === "double") return true;
      if (to === "float") {
        return isIntegerLiteral(literal) && literal.value >= 0 && literal.value < TWO_24;
      }
      if (to === "int") {
        return isIntegerLiteral(literal) && literal.value >= 0 && literal.value < TWO_31;
      }
      return false;
    case "long":
      if (to === "double") {
        return (
          isIntegerLiteral(literal) && Math.abs(literal.value) < TWO_53
        );
      }
      if (to === "ulong") {
        return isIntegerLiteral(literal) && literal.value >= 0;
      }
      return false;
    case "ulong":
      if (to === "double") {
        return (
          isIntegerLiteral(literal) && literal.value >= 0 && literal.value < TWO_53
        );
      }
      if (to === "long") {
        return isIntegerLiteral(literal) && literal.value >= 0 && literal.value < TWO_63;
      }
      return false;
    case "float":
      return to === "double";
    case "double":
      return to === "float" && literal !== undefined && literal.isFloat;
    default:
      return false;
  }
}
