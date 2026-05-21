import React from 'react'
import Header from './Header'

const HeaderFooter = ({ children }) => {
  return (
    <div>
        <Header />
        {children}
    </div>
    )
}

export default HeaderFooter