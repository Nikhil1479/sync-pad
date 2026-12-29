from typing import Dict, List, Union

TextOperationComponent = Dict[str, Union[int, str]]
TextOperation = List[TextOperationComponent]


def utf16_length(value: str) -> int:
    return len(value.encode("utf-16-le", errors="surrogatepass")) // 2


def normalize_operation(operation: TextOperation) -> TextOperation:
    normalized: TextOperation = []
    for component in operation:
        if not isinstance(component, dict):
            raise ValueError("Each operation component must be an object")
        if len(component) != 1:
            raise ValueError("Each operation component must have exactly one action")

        action, value = next(iter(component.items()))
        if action in ("retain", "delete"):
            if not isinstance(value, int) or isinstance(value, bool) or value < 0:
                raise ValueError(f"{action} must be a non-negative integer")
            if value == 0:
                continue
        elif action == "insert":
            if not isinstance(value, str):
                raise ValueError("insert must be a string")
            if not value:
                continue
        else:
            raise ValueError(f"Unknown text operation action: {action}")

        if normalized and action in normalized[-1]:
            normalized[-1][action] += value
        else:
            normalized.append({action: value})

    return normalized


def apply_operation(operation: TextOperation, source: str) -> str:
    source_bytes = source.encode("utf-16-le", errors="surrogatepass")
    result: List[bytes] = []
    offset = 0

    for component in normalize_operation(operation):
        if "retain" in component:
            length = component["retain"]
            result.append(source_bytes[offset * 2:(offset + length) * 2])
            offset += length
        elif "delete" in component:
            offset += component["delete"]
        else:
            result.append(component["insert"].encode("utf-16-le", errors="surrogatepass"))

    if offset != len(source_bytes) // 2:
        raise ValueError("Text operation does not cover its source text")

    return b"".join(result).decode("utf-16-le", errors="surrogatepass")


def transform_operations(first: TextOperation, second: TextOperation):
    """Return both operations transformed to apply in either order."""
    first = normalize_operation(first)
    second = normalize_operation(second)
    first_index = second_index = 0
    first_remaining = second_remaining = 0
    first_prime: TextOperation = []
    second_prime: TextOperation = []

    def push_retain(operation: TextOperation, amount: int) -> None:
        if amount > 0:
            operation.append({"retain": amount})

    def push_delete(operation: TextOperation, amount: int) -> None:
        if amount > 0:
            operation.append({"delete": amount})

    while first_index < len(first) or second_index < len(second):
        first_component = first[first_index] if first_index < len(first) else None
        second_component = second[second_index] if second_index < len(second) else None

        if first_component and "insert" in first_component:
            inserted = first_component["insert"]
            first_prime.append({"insert": inserted})
            push_retain(second_prime, utf16_length(inserted))
            first_index += 1
            continue

        if second_component and "insert" in second_component:
            inserted = second_component["insert"]
            push_retain(first_prime, utf16_length(inserted))
            second_prime.append({"insert": inserted})
            second_index += 1
            continue

        if first_component is None or second_component is None:
            raise ValueError("Text operations do not share the same source text")

        if first_remaining == 0:
            first_remaining = first_component.get("retain", first_component.get("delete", 0))
        if second_remaining == 0:
            second_remaining = second_component.get("retain", second_component.get("delete", 0))

        amount = min(first_remaining, second_remaining)
        if amount <= 0:
            raise ValueError("Invalid text operation component")

        if "retain" in first_component and "retain" in second_component:
            push_retain(first_prime, amount)
            push_retain(second_prime, amount)
        elif "delete" in first_component and "retain" in second_component:
            push_delete(first_prime, amount)
        elif "retain" in first_component and "delete" in second_component:
            push_delete(second_prime, amount)

        first_remaining -= amount
        second_remaining -= amount
        if first_remaining == 0:
            first_index += 1
        if second_remaining == 0:
            second_index += 1

    return normalize_operation(first_prime), normalize_operation(second_prime)
