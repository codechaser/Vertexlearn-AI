# React Components: A Practical Learning Note

Source basis: React documentation, “Your First Component” at https://react.dev/learn/your-first-component. The explanations below are paraphrased for an isolated VertexLearn test course.

A React component is a reusable piece of user interface. It is commonly written as a JavaScript function that returns JSX. Component names begin with a capital letter, while lowercase JSX names represent built-in HTML elements.

```jsx
function GreetingCard({ name }) {
  return <article><h2>Hello, {name}!</h2></article>;
}
```

The `GreetingCard` function receives `name` as a prop and returns an article containing a heading. A parent can render it with `<GreetingCard name="Maya" />`. React uses the uppercase `G` to recognize this as a component and passes the supplied value through props.

Components can be composed by rendering one inside another. For example, a `Gallery` component can return a `<section>` and include several `<GreetingCard />` elements. Defining reusable components once lets a page use the same UI in multiple places while keeping each component responsible for a clear part of the interface.

When a component returns multiple JSX elements, wrap them in a shared parent such as a `<section>` or a fragment (`<>...</>`). A multiline return expression should be wrapped in parentheses so JavaScript does not treat the next line as the end of the return statement.

Practical example: a course page could define `LessonBadge({ title })` to display one lesson title, then render `<LessonBadge title="Components" />` in a lesson list. The parent supplies data through props; the child component turns that data into its own JSX.

Key ideas: components are reusable UI building blocks; function components return JSX; uppercase names distinguish custom components from HTML tags; props pass information from a parent; and composition builds larger interfaces from smaller components.
